# Bad Case 记录

跑了一段时间，遇到的问题都整理在这里。每条按"症状/原因/修复/修复后效果"四段写。

## 总览

| # | 类型 | 严重度 | 发现日 | 修复日 | 所在阶段 |
|---|---|---|---|---|---|
| [01](#bad-case-01) | 误召回 | 高 | 2026-03-15 | 2026-03-15 | 静态规则 |
| [02](#bad-case-02) | 漏召回 | 中 | 2026-03-18 | 2026-03-19 | 数据源 |
| [03](#bad-case-03) | 误召回 | 高 | 2026-03-21 | 2026-03-21 | 静态规则 |
| [04](#bad-case-04) | 重复推送 | 中高 | 2026-03-24 | 2026-03-25 | Memory |
| [05](#bad-case-05) | 分类错误 | 中 | 2026-03-28 | 2026-03-29 | Reflection |
| [06](#bad-case-06) | 漏召回 | 中 | 2026-04-02 | 2026-04-03 | 窗口 |
| [07](#bad-case-07) | LLM 幻觉 | 高 | 2026-04-05 | 2026-04-06 | Reflection |
| [08](#bad-case-08) | 性能 | 低 | 2026-04-10 | 2026-04-10 | Orchestrator |
| [09](#bad-case-09) | 跨天积压 | 中高 | 2026-04-14 | 2026-04-15 | Planning |
| [10](#bad-case-10) | 冷启动 | 中 | 2026-04-18 | 2026-04-19 | Memory |

---

## Bad Case 01 — 招聘帖混进首页 <a id="bad-case-01"></a>

**症状**
某天 Radar 推送了 4 条标题含 `AI` 的招聘内容："XX AI 公司招聘 AI 产品经理"、"Hiring: AI Research Engineer" 等。

**原因**
36 氪快讯和 ProductHunt 都收录了招聘内容；当时 `NOISE_KEYWORDS` 只有 `discount / 限时折扣` 这类营销词，没覆盖招聘语义。

**修复**
```diff
  const NOISE_KEYWORDS = [
+     '招聘', '招人', 'hiring', 'we are hiring', 'job opening',
      '限时折扣', '大促', '秒杀',
  ];
```

**修复后**
后续 30 天没再出现招聘类误召回。

---

## Bad Case 02 — HuggingFace Space 全漏掉 <a id="bad-case-02"></a>

**症状**
重磅发布（如 `black-forest-labs/FLUX.1-dev`）当天没出现在结果里。

**原因**
当时 HF Collector 只抓 `/api/models`，但 FLUX 最初发布在 `/api/spaces`。

**修复**
HF Collector 改成并行抓 models + spaces + datasets，归一化后合并。

**修复后**
基于连续 14 天的人工抽检，新模型命中率从 68% 提到 97%。

---

## Bad Case 03 — 电竞赛果混进来 <a id="bad-case-03"></a>

**症状**
某天结果里出现 "XX 战队 2-0 击败 YY 战队"。

**原因**
36 氪 AI 频道里其实混了一些其他类目，有条讲"AI 解说员在电竞比赛"的报道被 `AI` 关键词命中。

**修复**
- Reflection 静态层加比分模式正则：`/\d{1,2}[-:：]\d{1,2}\s*(战胜|击败|淘汰)/`
- `NOISE_KEYWORDS` 加入 `比分 / 赛果 / 冠军 / score`

**修复后**
后续 30 天没再出现赛事内容。这种关键词召回的边界 case 后来基本都靠 LLM 二审兜住。

---

## Bad Case 04 — 同一条推了 3 次 <a id="bad-case-04"></a>

**症状**
某条 HuggingFace 热门模型在周六、周日、周一被连续推了 3 次。

**原因**
最初的去重是 URL 完全匹配，但 HF API 返回的 URL 有时带 `?page=1` 有时不带，匹配失败。

**修复**
改成组合指纹 `MD5(url + title 前 30 字符)`，URL 做轻量归一化：

```javascript
_fingerprint(item) {
    const base = (item.url || '') + '|' + (item.title || '').trim().substring(0, 30);
    return crypto.createHash('md5').update(base).digest('hex').substring(0, 16);
}
```

**修复后**
重复推送率从 8% 降到 0.3%。残留的 0.3% 是转载内容标题被改过，不算 bug。

---

## Bad Case 05 — "开源新模型"被分到"社区活动" <a id="bad-case-05"></a>

**症状**
标题 `"We are open-sourcing our new multimodal model"` 被分到"社区活动"。

**原因**
`CATEGORY_KEYWORDS` 把 `open-source / 开源` 放在"社区活动"，因为字面上"开源"听起来像社区行为。

**修复**
把 `open-source / 开源` 移到"玩法创新"，并在 LLM Prompt 里加了一句区分：

> "开源模型/开源框架 → 玩法创新；开源社区治理/基金会动态 → 社区活动"

**修复后**
这类分类错误从 12% 降到 2%。

---

## Bad Case 06 — 海外深夜发布漏掉 <a id="bad-case-06"></a>

**症状**
Anthropic 在美东 22:00（北京时间次日 10:00）发布新模型，当天 09:00 的 Radar 没收录。

**原因**
窗口默认是 UTC 24h，但任务在 UTC+8 09:00 跑，凌晨 2:00 之后发布的会错过。

**修复**
窗口改成"上次运行时间 → 当前时间"动态窗口，不再写死 24h。

**修复后**
海外新品漏召回率从 18% 降到 2%。

---

## Bad Case 07 — LLM 把今天的内容当旧闻 <a id="bad-case-07"></a>

**症状**
某条当天发布的内容被 LLM 标 `{quality: "reject", reason: "旧闻"}`。

**原因**
LLM 看不到当前时间，按训练数据的时间感判断，以为是它见过的旧内容。

**修复**
Prompt 显式注入当前日期：

```diff
+ 当前审查时间：${new Date().toISOString()}
+ 请只把日期早于【当前时间 - 7 天】的视为旧闻
```

同时改了合并策略：之前是"任一拒绝即剔除"，改成"两者都不确定则保留"，避免 LLM 一时抽风把内容杀掉。

**修复后**
LLM 误杀率从 4% 降到 0.5%。

---

## Bad Case 08 — Collector 串行调用太慢 <a id="bad-case-08"></a>

**症状**
最早 4 个 Collector 串行，总耗时 30s+。

**原因**
最初写代码偷懒：`await A(); await B(); await C(); await D();`

**修复**
```javascript
await Promise.all(this.tools.map(t => t.fetch(...)));
```

**修复后**
总耗时从 30s 降到 6s。

---

## Bad Case 09 — 周一开机丢失周末积压 <a id="bad-case-09"></a>

**症状**
周五下班前正常跑完，周末没运行，周一开机时窗口默认 24h，结果周末两天的内容全丢。

**原因**
最初 Planning 的窗口是"当前时间往前 24h"，没读 STM。

**修复**
Planning 从 STM 读 `lastRun`，有就从 `lastRun` 开始。这样周一会自动变成"周五下班 → 周一早上"的大窗口，pageSize 也根据 `daySpan` 放大。

**修复后**
周末积压场景的漏召回率从 100% 降到 3%。

---

## Bad Case 10 — 首次运行刷屏 <a id="bad-case-10"></a>

**症状**
新装第一次跑，所有数据源都返回大量内容，一次推了 200+ 条。

**原因**
冷启动时 Long-Term Memory 是空的，所有内容都是"没见过"。

**修复**
首次运行 Planning 默认只回溯 24h（`TIME_WINDOW_HOURS=24`），并在 Reflection 里用 `score < 0.3` 阈值做一次冷启动压制。

**修复后**
冷启动首日推送从 200+ 降到 15 条以内。

---

## 小结

整理完发现，这些问题大致分两类：

- **规则/数据层面的**（01/02/03/05）：基本靠加规则、加数据源覆盖解决
- **时间/状态层面的**（06/09/10）：靠 Memory 把时间连续性建模清楚
- **LLM 自身问题**（07）：靠 prompt 注入上下文 + 静态规则兜底
- **工程层面的**（04/08）：去重 key 设计、并发

后面再遇到新问题会按这个格式继续往下记。
