# RSI 智能数据分析与自进化 —— 接口文档与运维手册

> 对应需求：`.codeartsdoer/specs/smart_analytics_rsi/spec.md`
> 对应设计：`.codeartsdoer/specs/smart_analytics_rsi/design.md`
> 对应任务：`.codeartsdoer/specs/smart_analytics_rsi/tasks.md`

## 1. 概述

`rsi-agent` 是智能数据分析与 RSI 自进化闭环的统一 Edge Function：

- **智能数据分析**：对已授权多平台（抖音/TikTok/小红书/快手/B站）投放与视频表现数据做多维诊断，输出结构化结论、趋势异常与针对性决策建议。
- **智能决策建议**：建议含证据引用、预期影响区间与置信度，采纳/忽略/无效反馈回流为偏好证据。
- **RSI 自进化闭环**：强制「失败归因 → 优化提案 → 影子回归 → 验收写回」四阶段不可跳步，全程版本化、可回滚。
- **L1 MAPL**：用户偏好 → 可检索、可确认、可审批、可回滚的用户级策略。
- **L2 PLRM**：采纳/修改/重试/选择等行为 → 偏好证据 → 奖励模型与个性化适配。
- **L3 ARSE**：任务轨迹反思 → 技能提炼 → 影子验证 → 技能库沉淀。

统一响应信封：`{ "code": 0, "message": "success", "data": ... }`，非 0 即错误。

## 2. Action 清单

### 2.1 智能分析与决策建议

| Action | 请求参数 | 返回 | 关键约束 |
|---|---|---|---|
| `analyze_video_data` | `platforms: string[]`, `dateFrom`, `dateTo`, `projectId?` | `{ job: { id, status } }` | 至少一个授权渠道；`dateFrom ≤ dateTo`；样本不足置 `sufficientData=false` |
| `get_analysis_report` | `jobId` | `AnalysisReport` | 报告含统计区间、刷新时点、数据质量、异常列表 |
| `list_suggestions` | `jobId` | `DecisionSuggestion[]` | 每条建议至少 1 条证据；效果用区间+置信度 |
| `submit_suggestion_feedback` | `suggestionId`, `feedback: adopted/ignored/invalid/none` | `null` | 反馈生成 `preference_evidence`（采纳→正样本，忽略/无效→负样本） |

### 2.2 RSI 闭环总控

| Action | 请求参数 | 返回 | 关键约束 |
|---|---|---|---|
| `list_cycles` | – | `RsiCycle[]`（附最新提案/回归） | 按用户隔离 |
| `create_cycle` | `trigger: metric_below_target/user_flagged/manual`, `targetRef`, `note?` | `RsiCycle` | 初始状态 `pending_attribution` |
| `run_attribution` | `cycleId` | `RsiCycle` | 仅 `pending_attribution` 可执行；无数据转 `manual` |
| `create_proposal` | `cycleId`, `evalMetric`, `baselineRef`, `passThreshold` | `OptimizationProposal` | 三必填，缺任一返回 `4101`；仅 `attributed` 可创建 |
| `start_shadow_regression` | `proposalId` | `ShadowRegression` | 隔离离线回放；`degraded=true` 表示未接外部评测 |
| `approve_writeback` | `cycleId` | `{ version }` | 仅 `conclusion=passed` 且待审批可写回；重复提交幂等 |
| `rollback_writeback` | `cycleId`, `targetVersion` | `null` | 恢复历史版本并审计；失败返回 `4104` |

### 2.3 L1 MAPL 用户级策略

| Action | 请求参数 | 返回 | 关键约束 |
|---|---|---|---|
| `infer_policies` | – | `UserPolicy[]` | 从 `user_style_preferences` 归纳候选，候选态不生效 |
| `list_policies` | `keyword?`, `scene?`, `platform?` | `UserPolicy[]` | fts GIN 检索；无命中返回通用策略并标记 `fallback: true` |
| `confirm_policy` | `id`, `edits?` | `UserPolicy` | 仅候选态可确认 |
| `submit_policy_for_approval` | `id` | `UserPolicy` | 仅已确认可提交 |
| `approve_policy` | `id` | `UserPolicy` | 审批通过生成 `user_policy_versions` 快照，版本单调递增 |
| `rollback_policy` | `id`, `version` | `UserPolicy` | 恢复历史版本并写审计 |

### 2.4 L2 PLRM 偏好学习

| Action | 请求参数 | 返回 | 关键约束 |
|---|---|---|---|
| `list_evidence` | `kind?`, `polarity?`, `from?`, `to?` | `PreferenceEvidence[]` | 仅本人数据 |
| `get_reward_model` | – | `RewardModel` | 证据不足降级通用模型并标记 `coldStart: true` |
| `list_adapters` | – | `PersonalizationAdapter[]` | 首次访问自动创建未启用适配器 |
| `toggle_adapter` | `adapterId`, `enabled` | `PersonalizationAdapter` | 启用前校验 L1 前置；可回退 |
| `clear_my_preferences` | – | `null` | 仅清除本人偏好并写审计 |

### 2.5 L3 ARSE 技能进化

| Action | 请求参数 | 返回 | 关键约束 |
|---|---|---|---|
| `distill_skills` | `trajectoryIds: string[]` | `Skill[]` | 轨迹不足返回空列表（前端提示继续使用） |
| `verify_skill` | `skillId` | `Skill` | 需 L1/L2 稳定运转；样本不足保持待验证留档 |
| `list_skills` | `query?` | `Skill[]` | fts 检索；无命中不强行复用 |
| `offline_skill` | `skillId` | `Skill` | 版本化下线 |
| `rollback_skill` | `skillId`, `version` | `Skill` | 恢复历史版本 |

## 3. 错误码

| 错误码 | 名称 | 含义 |
|---|---|---|
| 1001 | MISSING_ACTION | 缺少 action 参数 |
| 1002 | UNKNOWN_ACTION | 未知 action |
| 4001 | AUTH_REQUIRED | 需要登录或至少一个平台授权 |
| 4002 | INVALID_RANGE | 时间范围或参数非法 |
| 4003 | DATA_QUALITY | 数据质量不足（全零/负值/样本不足） |
| 4100 | INVALID_STATE | 状态机不允许当前操作（含跳步） |
| 4101 | PROPOSAL_INCOMPLETE | 优化提案三必填缺失或非法 |
| 4102 | REGRESSION_NOT_PASSED | 影子回归未通过，禁止写回 |
| 4103 | WRITEBACK_CONFLICT | 并发写回冲突 |
| 4104 | ROLLBACK_FAILED | 回滚失败或目标版本不存在 |
| 4105 | PREREQUISITE_NOT_MET | 三层递进前置未满足，禁止越级启用 |
| 4201 | POLICY_ISOLATION | 跨用户/团队策略访问被拒绝 |
| 5001 | ANALYSIS_TIMEOUT | 分析超时（先返回 partial） |

## 4. 数据表与迁移

| 迁移文件 | 内容 |
|---|---|
| `00030_rsi_analysis_schema.sql` | `analysis_jobs` / `analysis_reports` / `decision_suggestions` |
| `00031_rsi_loop_schema.sql` | `rsi_cycles` / `optimization_proposals` / `shadow_regressions`；`model_calls.meta` 扩展 |
| `00032_mapl_policy_schema.sql` | `user_policies` / `user_policy_versions`（含 fts GIN） |
| `00033_plrm_preference_schema.sql` | `preference_evidence` / `reward_models` / `personalization_adapters` |
| `00034_arse_skill_schema.sql` | `skills` / `skill_versions`（含 fts GIN） |

所有业务表启用 RLS：`user_id = auth.uid()`（团队策略按 `team_members` 校验）。关键变更写 `audit_logs`，AI 调用写 `model_calls`（含 `meta.cycle_id/version`），异常写 `error_logs`。

### 迁移执行

```bash
supabase db push                 # 推送全部待执行迁移
supabase migration list          # 校验 00030~00034 已应用
supabase functions deploy rsi-agent
```

执行后核验：

```sql
-- fts 索引存在
SELECT indexname FROM pg_indexes WHERE tablename IN ('user_policies', 'skills') AND indexdef LIKE '%GIN%';
-- 写回幂等唯一约束存在
SELECT conname FROM pg_constraint WHERE conname = 'optimization_proposals_writeback_idempotency';
```

## 5. 配置项（环境变量）

| 变量 | 默认值 | 说明 |
|---|---|---|
| `RSI_ANOMALY_THRESHOLD_PCT` | `20` | 环比异常阈值（±%） |
| `RSI_MIN_SAMPLE_DAYS` | `3` | 有效样本天数阈值 |
| `RSI_RETRIEVAL_TOPK` | `20` | 策略/技能检索返回条数 |
| `RSI_REGRESSION_PASS_MIN` | `0.02` | 影子回归通过阈值下限 |
| `RSI_LLM_TIMEOUT_MS` | `6000` | LLM 网关超时（超时走本地降级） |
| `RSI_REWARD_MIN_EVIDENCE` | `10` | 奖励模型脱离冷启动所需证据数 |
| `RSI_EVALUATOR_MODE` | `replay` | `external` 接外部评测服务；`replay` 为历史回放降级并标注 `degraded` |

## 6. 运维手册

### 6.1 监控告警

- **台账**：`model_calls` 按 `action` + `meta.cycle_id/version` 追踪每次分析与编排调用；`error_logs` 记录异常（`source='rsi-agent'`）。
- **关键指标**：分析首屏耗时（目标 ≤8s）、完整报告耗时（≤30s）、策略检索 P95（≤500ms）、影子回归启动（≤60s）、写回成功率与回滚次数。
- **告警建议**：`error_logs` 中 `action` 集中在 `approve_writeback`/`rollback_writeback` 时告警；`analysis_jobs.status='failed'` 连续出现时告警。

### 6.2 回滚操作

1. **策略回滚**：在 RSI 自进化页「L1 策略」对已生效策略点击「回滚 vN」，或调用 `rollback_policy`；系统恢复历史快照并生成新版本，写 `audit_logs`。
2. **写回回滚**：在「闭环总览」对已写回闭环点击「回滚到上一版本」，或调用 `rollback_writeback`；目标为 `policy:<id>` / `skill:<id>` 时恢复对应版本快照。
3. **技能回滚**：在「L3 技能」对已下线技能点击「回滚 vN」，或调用 `rollback_skill`。
4. **自动回滚**：写回后核心指标回退触发告警（由监控侧发起 `rollback_writeback`）。

### 6.3 降级策略

- LLM 超时/不可用：分析摘要与建议改用本地规则生成；归因使用指标规则；技能提炼使用模板技能。
- 外部评测不可用：`RSI_EVALUATOR_MODE=replay` 时基于历史 `ad_performance` 离线回放，报告标注 `degraded: true`。
- 策略检索无命中：返回通用策略并标记 `fallback: true`，不中断生成链路。
- 未授权渠道：返回 `AUTH_REQUIRED` 并在前端展示授权引导，不产出确定性结论。

## 7. 测试

```bash
npm test        # 契约自检 + RSI 纯逻辑单元测试（tests/rsi.test.mjs）
npm run build   # 前端生产构建
```

单元测试覆盖：四阶段状态机不可跳步、策略五态/技能三态、提案三必填、异常阈值判定、行为→偏好极性、写回前置与幂等。