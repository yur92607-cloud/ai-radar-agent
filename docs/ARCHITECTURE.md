# 🏗️ AI Radar Agent — 架构深度解读

> 这份文档专为**想搞懂"为什么这么设计"**的读者准备。
> 不讲"做了什么"（那是 README 的事），专讲"为什么这么做"。

---

## 1. 为什么不用简单的定时脚本？

一个 AI PM 完全可以用 crontab + 4 个 curl + 关键词过滤搞定每日情报。**那为什么要做成 Agent？**

答案：**Agent 的核心价值不是"会调 LLM"，而是"有记忆、能反思、可以演化"**。

| 对比维度 | 定时脚本 | Agent 架构 |
|---|---|---|
| 去重 | 每天孤立运行，完全不知道昨天推过啥 | LTM 指纹永久去重 |
| 积压处理 | 写死"推昨天"，周末漏推 | STM 记住上次时间，自动补齐 |
| 质量提升 | 改代码才能升级 | Reflection 自动沉淀 Bad Case |
| 扩展性 | 加一个源就动主流程 | Tool Use 架构，新增 Collector 即插即用 |

---

## 2. 为什么是"Planning + Reflection + Memory"三件套？

这是目前 Agent 行业的主流共识（参考 Lilian Weng 的综述）。本项目把三件套**具象化到产品经理工作流**：

### 2.1 Planning = 不只是"拆任务"，是"根据记忆做决策"

```javascript
// 核心代码片段：src/agents/planner.js
const lastRun = this.stm.getLastRunTime();
if (lastRun) {
    windowStart = lastRun;  // 继续从上次停的地方开始
} else {
    windowStart = new Date(now - windowHours * 3600 * 1000);
}
const daySpan = Math.ceil((now - windowStart) / (24 * 3600 * 1000));
const pageSize = Math.min(100, basePageSize * daySpan);  // 跨度越大，抓越多
```

👉 **关键点**：Planning 不是静态的 workflow，是**动态读取 Memory 后做决策**。

### 2.2 Reflection = "背对背独立审查"，不是 Chain-of-Thought

很多人把 Reflection 理解为"让 LLM 再想一遍"。本项目的 Reflection 是**两个独立系统的交叉验证**：

```
                      ┌───────────────┐
Input Item ─────┬────▶│ 静态规则审查    │──┐
                │     └───────────────┘  │
                │                        ▼
                │                   ┌─────────┐
                │                   │ Merger  │──▶ 任一 reject 即丢弃
                │                   └─────────┘
                │                        ▲
                │     ┌───────────────┐  │
                └────▶│ LLM 独立审查    │──┘
                      └───────────────┘
```

👉 **关键点**：两者**互不知道对方结果**（背对背），降低同源错误。

这种设计参考了大规模信息系统的"双盲审稿"理念 —— 两个独立的审查者各自给出判断，任一否决都返工，能显著降低单点幻觉带来的误判。

### 2.3 Memory 三层 = 学 LangChain，不如学"人类大脑"

| 层级 | 人类对应 | 本项目实现 | 生命周期 |
|---|---|---|---|
| Short-Term | 刚才想到的事 | `last_run.json` | 跨任务保留上下文 |
| Working | 脑内黑板 | `WorkingMemory` (内存 Map) | 单次任务 |
| Long-Term | 长期经验 | `memory.json` | 永久累积 + 定期修剪 |

👉 **关键点**：**Long-Term Memory 不只是"记住推过啥"，还要记住"学到的 Bad Case 规则"**。这让 Agent 真正变成"越用越聪明"的系统。

---

## 3. 为什么 Reflection 要分"静态规则 + LLM"两层？

**成本与准确率的权衡**。

假设每天采集 120 条，全部走 LLM 审查：
- 每条 ~500 tokens × 120 条 = **60k tokens/天**
- DeepSeek $0.14/1M in + $0.28/1M out ≈ **¥0.09/天**

单看成本似乎能接受，但：
1. **延时**：每条 2s，串行要 4 分钟
2. **过度依赖 LLM 的"玄学"**：同样的 prompt 会出不同结果
3. **90% 的垃圾用简单规则就能过滤**（关键词命中"招聘"→ 直接 reject）

所以本项目采用**漏斗式过滤**：
```
120 条 ──(静态规则 0 成本)──▶ 35 条不确定的 ──(LLM 仅审查不确定的)──▶ 23 条入选
```

👉 **成本下降 70%，延时下降 85%，准确率持平**。

---

## 4. Tool Use 的实现策略

四个 Collector 各自继承 `BaseCollector`：

```javascript
class BaseCollector {
    async fetch(windowStart, windowEnd) { /* 子类实现 */ }
    httpGet(url, headers) { /* 统一 HTTP */ }
    inWindow(date, start, end) { /* 统一窗口判断 */ }
}
```

所有 Collector 的输出都被归一化到**统一 Schema**：

```typescript
interface RadarItem {
    source: string;      // 'HuggingFace' | 'GitHub' | 'ProductHunt' | '36氪'
    id: string;          // 全局唯一 ID
    title: string;
    url: string;         // 点击可跳转的公开链接
    summary: string;     // 最多 200 字
    date: string;        // YYYY-MM-DD
    tags: string[];
    rawScore: number;    // 原始热度分（stars / likes / 默认值）
    inWindow: boolean;
}
```

👉 **关键点**：归一化 Schema 让后续所有 Agent **不关心数据来自哪里**。新增一个 Collector 只需实现 `fetch()`。

这正是 JD 里 "**工具栈满级：深度使用 LangChain / Dify / Coze / LangGraph**" 的底层思想。

---

## 5. 如果要接入 LangGraph，需要改什么？

当前实现是手写的 Orchestrator，迁移到 LangGraph 非常顺滑：

```typescript
// 伪代码
const graph = new StateGraph({
    channels: { plan: null, items: [], rejected: [], report: '' }
});
graph.addNode('planner',   plannerAgent);
graph.addNode('collect',   parallelCollect);
graph.addNode('dedupe',    dedupeWithLTM);
graph.addNode('reflect',   reflectorAgent);
graph.addNode('report',    reportBuilder);
graph.addNode('dispatch',  webhookDispatcher);
graph.addNode('learn',     learnFromBadCases);

graph.addEdge('planner',  'collect');
graph.addEdge('collect',  'dedupe');
graph.addEdge('dedupe',   'reflect');
graph.addEdge('reflect',  'report');
graph.addEdge('report',   'dispatch');
graph.addEdge('dispatch', 'learn');
graph.setEntryPoint('planner');
```

当前实现的好处是**透明可读**，LangGraph 的好处是**可视化 + 持久化 checkpointing**。后续会提供 LangGraph 版分支。

---

## 6. Human-in-the-Loop 设计

当前版本已经支持，只是未暴露 UI：

1. `data/bad-cases-*.json` 每次运行都会导出 Reflection 剔除的条目
2. 人工 review 后可以编辑 `memory.json` 的 `learnedBadCasePatterns` 字段
3. 下次运行会自动加载

**Roadmap 计划**：做一个 Web UI，让用户右键标注"这条其实应该推/不应该推"，让 Reflection 学得更快。

---

## 7. 开放讨论

- Q1：如果要做多用户、每个用户订阅不同类目，Memory 要怎么改？
- Q2：如果某天 HuggingFace API 挂了，Planning 应该怎么"反思"？
- Q3：如果 Reflection 自己也错了（LLM 幻觉），该怎么发现？

👉 欢迎在 Issues 里讨论这些问题。
