-- 00032: L1 MAPL 用户级策略域 —— 用户策略与版本快照
-- 对应 spec 5.4 与 design 2.3「L1 域」
-- 五态状态机：候选 → 已确认 → 待审批 → 已生效 → 已回滚

-- ══════════════════════════════════════════════════════════════════════════
-- 1. user_policies：用户级策略（可检索 / 可确认 / 可审批 / 可回滚）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.user_policies (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  owner_type      text NOT NULL DEFAULT 'user' CHECK (owner_type IN ('user','team')),
  owner_id        text NOT NULL,
  scope_scene     text,
  scope_platform  text,
  title           text NOT NULL,
  content         text NOT NULL DEFAULT '',
  status          text NOT NULL DEFAULT 'candidate'
                  CHECK (status IN ('candidate','confirmed','pending_approval','active','rolled_back')),
  version         integer NOT NULL DEFAULT 1,
  source          text NOT NULL DEFAULT 'inferred',
  fts             tsvector GENERATED ALWAYS AS (
                    to_tsvector('simple',
                      coalesce(title, '') || ' ' || coalesce(content, '') || ' ' ||
                      coalesce(scope_scene, '') || ' ' || coalesce(scope_platform, '')
                    )
                  ) STORED,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_policies_user_status ON public.user_policies (user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_policies_scope ON public.user_policies (scope_scene, scope_platform);
CREATE INDEX IF NOT EXISTS idx_user_policies_fts ON public.user_policies USING GIN (fts);

ALTER TABLE public.user_policies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "user_policies_select_own" ON public.user_policies;
CREATE POLICY "user_policies_select_own" ON public.user_policies
  FOR SELECT TO authenticated USING (user_id = auth.uid() AND owner_type = 'user');
DROP POLICY IF EXISTS "user_policies_team_select" ON public.user_policies;
CREATE POLICY "user_policies_team_select" ON public.user_policies
  FOR SELECT TO authenticated
  USING (
    owner_type = 'team' AND EXISTS (
      SELECT 1 FROM public.team_members tm
      WHERE tm.team_id::text = user_policies.owner_id
        AND tm.user_id = auth.uid()
    )
  );

-- ══════════════════════════════════════════════════════════════════════════
-- 2. user_policy_versions：策略版本快照（审批生成，版本号单调递增）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.user_policy_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id   uuid NOT NULL REFERENCES public.user_policies(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  snapshot    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_policy_versions_unique UNIQUE (policy_id, version)
);

CREATE INDEX IF NOT EXISTS idx_user_policy_versions_policy ON public.user_policy_versions (policy_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_user_policy_versions_user ON public.user_policy_versions (user_id, created_at DESC);

ALTER TABLE public.user_policy_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "user_policy_versions_select_own" ON public.user_policy_versions;
CREATE POLICY "user_policy_versions_select_own" ON public.user_policy_versions
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 3. updated_at 自动维护
-- ══════════════════════════════════════════════════════════════════════════
DROP TRIGGER IF EXISTS trg_user_policies_updated_at ON public.user_policies;
CREATE TRIGGER trg_user_policies_updated_at
  BEFORE UPDATE ON public.user_policies
  FOR EACH ROW EXECUTE FUNCTION public.rsi_touch_updated_at();