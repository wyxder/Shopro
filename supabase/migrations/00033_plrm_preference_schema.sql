-- 00033: L2 PLRM 品味域 —— 偏好证据、奖励模型、个性化适配
-- 对应 spec 5.5 与 design 2.3「L2 域」
-- 用户行为（采纳/修改/重试/选择/放弃）→ 偏好证据 → 奖励模型 / 个性化 LoRA

-- ══════════════════════════════════════════════════════════════════════════
-- 1. preference_evidence：偏好证据（类型 × 极性 × 来源任务 × 时间）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.preference_evidence (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind                 text NOT NULL
                       CHECK (kind IN ('adopt','modify','retry','select','abandon')),
  polarity             text NOT NULL CHECK (polarity IN ('positive','negative')),
  source_task_id       text,
  source_suggestion_id uuid REFERENCES public.decision_suggestions(id) ON DELETE SET NULL,
  payload              jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at          timestamptz NOT NULL DEFAULT now(),
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_preference_evidence_user_time ON public.preference_evidence (user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_preference_evidence_kind ON public.preference_evidence (user_id, kind, polarity);
CREATE INDEX IF NOT EXISTS idx_preference_evidence_task ON public.preference_evidence (source_task_id);

ALTER TABLE public.preference_evidence ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "preference_evidence_select_own" ON public.preference_evidence;
CREATE POLICY "preference_evidence_select_own" ON public.preference_evidence
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 2. reward_models：奖励模型产物（候选排序打分；证据不足时冷启动降级）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.reward_models (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  team_id        uuid,
  cold_start     boolean NOT NULL DEFAULT true,
  evidence_count integer NOT NULL DEFAULT 0,
  ranking        jsonb NOT NULL DEFAULT '[]'::jsonb,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reward_models_user_unique UNIQUE (user_id)
);

CREATE INDEX IF NOT EXISTS idx_reward_models_team ON public.reward_models (team_id);

ALTER TABLE public.reward_models ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "reward_models_select_own" ON public.reward_models;
CREATE POLICY "reward_models_select_own" ON public.reward_models
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 3. personalization_adapters：个性化 LoRA 适配（受控启停、按用户/团队生效、可回退）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.personalization_adapters (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  team_id          uuid,
  scope            text NOT NULL DEFAULT 'user' CHECK (scope IN ('user','team')),
  name             text NOT NULL,
  enabled          boolean NOT NULL DEFAULT false,
  active_version   integer NOT NULL DEFAULT 1,
  fallback_version integer,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_personalization_adapters_user ON public.personalization_adapters (user_id, enabled);

ALTER TABLE public.personalization_adapters ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "personalization_adapters_select_own" ON public.personalization_adapters;
CREATE POLICY "personalization_adapters_select_own" ON public.personalization_adapters
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 4. updated_at 自动维护
-- ══════════════════════════════════════════════════════════════════════════
DROP TRIGGER IF EXISTS trg_reward_models_updated_at ON public.reward_models;
CREATE TRIGGER trg_reward_models_updated_at
  BEFORE UPDATE ON public.reward_models
  FOR EACH ROW EXECUTE FUNCTION public.rsi_touch_updated_at();

DROP TRIGGER IF EXISTS trg_personalization_adapters_updated_at ON public.personalization_adapters;
CREATE TRIGGER trg_personalization_adapters_updated_at
  BEFORE UPDATE ON public.personalization_adapters
  FOR EACH ROW EXECUTE FUNCTION public.rsi_touch_updated_at();