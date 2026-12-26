-- 00031: RSI 自进化闭环域 —— 闭环实例、优化提案、影子回归
-- 对应 spec 5.3 与 design 2.3「闭环域」
-- 四阶段不可跳步：失败归因 → 优化提案 → 影子回归 → 验收写回

-- ══════════════════════════════════════════════════════════════════════════
-- 1. rsi_cycles：闭环实例（阶段 + 十二态状态机 + 周期版本）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.rsi_cycles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_ref    text NOT NULL,
  trigger       text NOT NULL DEFAULT 'metric_below_target'
                CHECK (trigger IN ('metric_below_target','user_flagged','manual')),
  stage         text NOT NULL DEFAULT 'attribution'
                CHECK (stage IN ('attribution','proposal','regression','writeback')),
  status        text NOT NULL DEFAULT 'pending_attribution'
                CHECK (status IN (
                  'pending_attribution','attributed','proposal_ready',
                  'regressing','regression_passed','regression_failed',
                  'awaiting_approval','written_back','rolled_back',
                  'blocked','manual','archived'
                )),
  cycle_version integer NOT NULL DEFAULT 1,
  attribution   jsonb,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rsi_cycles_user_time ON public.rsi_cycles (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rsi_cycles_status ON public.rsi_cycles (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rsi_cycles_target ON public.rsi_cycles (target_ref);

ALTER TABLE public.rsi_cycles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rsi_cycles_select_own" ON public.rsi_cycles;
CREATE POLICY "rsi_cycles_select_own" ON public.rsi_cycles
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 2. optimization_proposals：优化提案（eval_metric/baseline_ref/pass_threshold 三必填）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.optimization_proposals (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cycle_id          uuid NOT NULL REFERENCES public.rsi_cycles(id) ON DELETE CASCADE,
  proposal_version  integer NOT NULL DEFAULT 1,
  target_ref        text NOT NULL,
  eval_metric       text NOT NULL,
  baseline_ref      text NOT NULL,
  pass_threshold    numeric NOT NULL,
  status            text NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','awaiting_regression','regressing','passed','rejected','written_back')),
  description       text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  -- 写回幂等：同一闭环同一提案版本同一写回目标只允许一条
  CONSTRAINT optimization_proposals_writeback_idempotency
    UNIQUE (cycle_id, proposal_version, target_ref)
);

CREATE INDEX IF NOT EXISTS idx_optimization_proposals_cycle ON public.optimization_proposals (cycle_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_optimization_proposals_user ON public.optimization_proposals (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_optimization_proposals_target ON public.optimization_proposals (target_ref);

ALTER TABLE public.optimization_proposals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "optimization_proposals_select_own" ON public.optimization_proposals;
CREATE POLICY "optimization_proposals_select_own" ON public.optimization_proposals
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 3. shadow_regressions：影子回归（隔离离线对照评测）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.shadow_regressions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  proposal_id   uuid NOT NULL REFERENCES public.optimization_proposals(id) ON DELETE CASCADE,
  baseline_ref  text NOT NULL,
  sample_from   date NOT NULL,
  sample_to     date NOT NULL,
  result        jsonb NOT NULL DEFAULT '[]'::jsonb,
  conclusion    text CHECK (conclusion IN ('passed','failed')),
  degraded      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  CONSTRAINT shadow_regressions_sample_range_check CHECK (sample_from <= sample_to)
);

CREATE INDEX IF NOT EXISTS idx_shadow_regressions_proposal ON public.shadow_regressions (proposal_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shadow_regressions_user ON public.shadow_regressions (user_id, created_at DESC);

ALTER TABLE public.shadow_regressions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "shadow_regressions_select_own" ON public.shadow_regressions;
CREATE POLICY "shadow_regressions_select_own" ON public.shadow_regressions
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 4. 台账纵向追踪扩展：model_calls.meta（透传 cycle_id/version，向后兼容增量列）
-- ══════════════════════════════════════════════════════════════════════════
ALTER TABLE public.model_calls
  ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}'::jsonb;

-- record_model_call 扩展 meta 参数（旧调用不传 p_meta 保持兼容）
CREATE OR REPLACE FUNCTION public.record_model_call(
  p_user_id uuid,
  p_action text,
  p_provider text,
  p_model text,
  p_status text,
  p_latency_ms integer,
  p_credits_cost integer,
  p_cache_key text DEFAULT NULL,
  p_error_msg text DEFAULT NULL,
  p_meta jsonb DEFAULT NULL
) RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH ins AS (
    INSERT INTO model_calls
      (user_id, action, provider, model, status, latency_ms, credits_cost, cache_key, error_msg, meta)
    VALUES
      (p_user_id, p_action, p_provider, p_model, p_status, p_latency_ms,
       p_credits_cost, p_cache_key, p_error_msg, COALESCE(p_meta, '{}'::jsonb))
    RETURNING 1
  )
  SELECT COALESCE(SUM(credits_cost), 0)::integer
  FROM model_calls
  WHERE user_id = p_user_id
    AND created_at >= date_trunc('day', now());
$$;

-- ══════════════════════════════════════════════════════════════════════════
-- 5. updated_at 自动维护（复用 00030 定义的函数）
-- ══════════════════════════════════════════════════════════════════════════
DROP TRIGGER IF EXISTS trg_rsi_cycles_updated_at ON public.rsi_cycles;
CREATE TRIGGER trg_rsi_cycles_updated_at
  BEFORE UPDATE ON public.rsi_cycles
  FOR EACH ROW EXECUTE FUNCTION public.rsi_touch_updated_at();

DROP TRIGGER IF EXISTS trg_optimization_proposals_updated_at ON public.optimization_proposals;
CREATE TRIGGER trg_optimization_proposals_updated_at
  BEFORE UPDATE ON public.optimization_proposals
  FOR EACH ROW EXECUTE FUNCTION public.rsi_touch_updated_at();