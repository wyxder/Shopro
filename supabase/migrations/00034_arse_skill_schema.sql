-- 00034: L3 ARSE 技能域 —— 技能库与版本快照
-- 对应 spec 5.6 与 design 2.3「L3 域」
-- 待验证 → 已验证 → 已下线；未验证技能禁止影响线上生成

-- ══════════════════════════════════════════════════════════════════════════
-- 1. skills：技能库条目（适用场景 / 步骤 / 预期效果 / 验证状态 / 版本）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.skills (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name                text NOT NULL,
  scene               text NOT NULL,
  steps               jsonb NOT NULL DEFAULT '[]'::jsonb,
  effect              text,
  effect_metric       jsonb NOT NULL DEFAULT '{}'::jsonb,
  verify_state        text NOT NULL DEFAULT 'pending_verified'
                      CHECK (verify_state IN ('pending_verified','verified','offline')),
  version             integer NOT NULL DEFAULT 1,
  source_trajectories jsonb NOT NULL DEFAULT '[]'::jsonb,
  fts                 tsvector GENERATED ALWAYS AS (
                        to_tsvector('simple',
                          coalesce(name, '') || ' ' || coalesce(scene, '') || ' ' || coalesce(effect, '')
                        )
                      ) STORED,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT skills_user_name_unique UNIQUE (user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_skills_user_state ON public.skills (user_id, verify_state, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_skills_fts ON public.skills USING GIN (fts);

ALTER TABLE public.skills ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "skills_select_own" ON public.skills;
CREATE POLICY "skills_select_own" ON public.skills
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 2. skill_versions：技能版本快照（上线/下线/回滚保留历史）
-- ══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.skill_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  skill_id    uuid NOT NULL REFERENCES public.skills(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  snapshot    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT skill_versions_unique UNIQUE (skill_id, version)
);

CREATE INDEX IF NOT EXISTS idx_skill_versions_skill ON public.skill_versions (skill_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_skill_versions_user ON public.skill_versions (user_id, created_at DESC);

ALTER TABLE public.skill_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "skill_versions_select_own" ON public.skill_versions;
CREATE POLICY "skill_versions_select_own" ON public.skill_versions
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- ══════════════════════════════════════════════════════════════════════════
-- 3. updated_at 自动维护
-- ══════════════════════════════════════════════════════════════════════════
DROP TRIGGER IF EXISTS trg_skills_updated_at ON public.skills;
CREATE TRIGGER trg_skills_updated_at
  BEFORE UPDATE ON public.skills
  FOR EACH ROW EXECUTE FUNCTION public.rsi_touch_updated_at();