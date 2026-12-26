-- 00030: RSI 智能数据分析域 —— 分析任务、分析报告、决策建议
-- 对应 spec 5.1 / 5.2 与 design 2.3「分析域」

-- ══════════════════════════════════════════════════════════════════════════
-- 1. analysis_jobs：智能分析任务（异步状态机 pending→running→success/partial/failed）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.analysis_jobs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id     text,
  platforms      text[] NOT NULL DEFAULT '{}',
  date_from      date NOT NULL,
  date_to        date NOT NULL,
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','running','success','failed','partial')),
  error_message  text,
  started_at     timestamptz,
  finished_at    timestamptz,
  meta           jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT analysis_jobs_date_range_check CHECK (date_from <= date_to)
);

CREATE INDEX IF NOT EXISTS idx_analysis_jobs_user_time ON public.analysis_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analysis_jobs_status ON public.analysis_jobs (status, created_at DESC);

ALTER TABLE public.analysis_jobs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "analysis_jobs_select_own" ON public.analysis_jobs;
CREATE POLICY "analysis_jobs_select_own" ON public.analysis_jobs
  FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS "analysis_jobs_insert_own" ON public.analysis_jobs;
CREATE POLICY "analysis_jobs_insert_own" ON public.analysis_jobs
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 2. analysis_reports：分析报告（统计时间范围 / 数据质量 / 诊断结论 / 异常）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.analysis_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  job_id           uuid NOT NULL REFERENCES public.analysis_jobs(id) ON DELETE CASCADE,
  statistics_from  date NOT NULL,
  statistics_to    date NOT NULL,
  refreshed_at     timestamptz NOT NULL DEFAULT now(),
  sufficient_data  boolean NOT NULL DEFAULT true,
  data_quality     jsonb NOT NULL DEFAULT '{"incomplete": false, "missingPlatforms": [], "note": null}'::jsonb,
  summary          text NOT NULL DEFAULT '',
  anomalies        jsonb NOT NULL DEFAULT '[]'::jsonb,
  metrics          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_analysis_reports_job ON public.analysis_reports (job_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analysis_reports_user ON public.analysis_reports (user_id, created_at DESC);

ALTER TABLE public.analysis_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "analysis_reports_select_own" ON public.analysis_reports;
CREATE POLICY "analysis_reports_select_own" ON public.analysis_reports
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 3. decision_suggestions：智能决策建议（证据绑定 + 预期影响区间 + 反馈状态）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.decision_suggestions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  job_id           uuid REFERENCES public.analysis_jobs(id) ON DELETE CASCADE,
  report_id        uuid REFERENCES public.analysis_reports(id) ON DELETE SET NULL,
  action           text NOT NULL,
  priority         text NOT NULL DEFAULT 'medium'
                   CHECK (priority IN ('high','medium','low')),
  evidence         jsonb NOT NULL DEFAULT '[]'::jsonb
                   CHECK (jsonb_typeof(evidence) = 'array' AND jsonb_array_length(evidence) >= 1),
  expected_impact  jsonb NOT NULL DEFAULT '{"lowPct": 0, "highPct": 0, "confidence": 0}'::jsonb,
  quality_metric   text NOT NULL
                   CHECK (quality_metric IN ('completion_rate','ctr','cvr','roas')),
  feedback         text NOT NULL DEFAULT 'none'
                   CHECK (feedback IN ('none','adopted','ignored','invalid')),
  conflict_group   text,
  conflict_note    text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_decision_suggestions_job ON public.decision_suggestions (job_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_decision_suggestions_user ON public.decision_suggestions (user_id, feedback, created_at DESC);

ALTER TABLE public.decision_suggestions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "decision_suggestions_select_own" ON public.decision_suggestions;
CREATE POLICY "decision_suggestions_select_own" ON public.decision_suggestions
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 4. updated_at 自动维护
-- ══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.rsi_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_analysis_jobs_updated_at ON public.analysis_jobs;
CREATE TRIGGER trg_analysis_jobs_updated_at
  BEFORE UPDATE ON public.analysis_jobs
  FOR EACH ROW EXECUTE FUNCTION public.rsi_touch_updated_at();

DROP TRIGGER IF EXISTS trg_decision_suggestions_updated_at ON public.decision_suggestions;
CREATE TRIGGER trg_decision_suggestions_updated_at
  BEFORE UPDATE ON public.decision_suggestions
  FOR EACH ROW EXECUTE FUNCTION public.rsi_touch_updated_at();