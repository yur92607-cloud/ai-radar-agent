# 架构说明

这份文档讲"为什么这么做"。"做了什么"在 README 里。

## 1. 为什么不直接写定时脚本

最早其实就是 crontab + 几个 curl + 关键词过滤，能跑起来。但用了一段时间发现几个问题，所以改成了现在这个结构：

| 维度 | 定时脚本 | 现在的实现 |
|---|---|---|
| 去重 | 每天独立运行，不知道昨天推过啥 | Long-Term Memory 永久指纹 |
| 周末积压 | 写死"推昨天"，周一会漏 | Short-Term Memory 记上次时间 |
| 升级方式 | 改代码 | Reflection 沉淀新规则 |
| 加数据源 | 改主流程 | Collector 基类，加一个就行 |

不是 Agent 一定比脚本好，只是这几个具体问题用 Agent 这套抽象去解比较顺手。

## 2. Planning / Reflection / Memory

### 2.1 Planning：根据记忆决定怎么跑

Planning 不是把流程固定下来，而是先读记忆再决定窗口和参数：

```javascript
// src/agents/planner.js
const lastRun = this.stm.getLastRunTime();
if (lastRun) {
    windowStart = lastRun;
} else {
    windowStart = new Date(now - windowHours * 3600 * 1000);
}
const daySpan = Math.ceil((now - windowStart) / (24 * 3600 * 1000));
const pageSize = Math.min(100, basePageSize * daySpan);
```

跨度大的时候 pageSize 自动放大，避免周末两天的内容被默认 page size 截掉。

### 2.2 Reflection：两路独立审查

Reflection 不是"让 LLM 再想一遍"，而是两路并行、互不知情：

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

两路互相不感知对方结果，是想降低同源错误。如果两路都基于同一个 prompt，LLM 的偏差会被放大。

### 2.3 Memory：三层

| 层级 | 实现 | 生命周期 |
|---|---|---|
| Short-Term | `last_run.json` | 跨任务保留时间戳 |
| Working | 内存 Map | 单次任务 |
| Long-Term | `memory.json` | 永久累积 + 定期修剪 |

Long-Term 里除了去重指纹，还存了从 Bad Case 自动沉淀下来的过滤规则（`learnedBadCasePatterns`），每次跑都会读进 Planning。

## 3. Reflection 为什么分两层

成本和准确率的权衡。

每天采集大约 120 条，全走 LLM：
- ~500 tokens × 120 ≈ 60k tokens/天
- DeepSeek $0.14/1M in + $0.28/1M out ≈ ¥0.09/天

成本能接受，但有几个问题：
1. 串行调用每条 ~2s，全跑要 4 分钟
2. LLM 输出有波动，同样的 prompt 偶尔会给不同结果
3. 大部分明显的垃圾用关键词就能过掉，没必要走 LLM

所以做成漏斗：
```
120 条 ──静态规则──▶ 35 条不确定的 ──LLM──▶ 23 条入选
```

这样大部分内容不走 LLM，成本和延时都降下来，而准确率没变差。

## 4. Collector 设计

四个 Collector 都继承 `BaseCollector`：

```javascript
class BaseCollector {
    async fetch(windowStart, windowEnd) { /* 子类实现 */ }
    httpGet(url, headers) { /* 统一 HTTP */ }
    inWindow(date, start, end) { /* 统一窗口判断 */ }
}
```

输出统一 schema：

```typescript
interface RadarItem {
    source: string;      // 'HuggingFace' | 'GitHub' | 'ProductHunt' | '36氪'
    id: string;
    title: string;
    url: string;
    summary: string;
    date: string;
    tags: string[];
    rawScore: number;
    inWindow: boolean;
}
```

后续所有 Agent 不关心数据来源，加新数据源只需要实现 `fetch()`。

## 5. 迁移到 LangGraph 的草稿

目前是手写 Orchestrator，如果换成 LangGraph 大致是这样：

```typescript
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

手写版本好处是直观能改，LangGraph 好处是可视化和 checkpointing。后面会单独开一个分支试。

## 6. Human-in-the-Loop

目前已经支持，只是没做 UI：

1. `data/bad-cases-*.json` 每次运行会导出 Reflection 剔除的条目
2. 人工 review 后可以改 `memory.json` 的 `learnedBadCasePatterns`
3. 下次运行会自动加载

后续想做一个 Web UI，在推送内容上能直接标"应推/不应推"，加速规则沉淀。

## 7. 还没想清楚的几个问题

- 多用户的话 Memory 怎么分隔（按用户开 partition？还是共享 + 个性化策略层？）
- 某个数据源挂了，Planning 应该怎么处理（重试？跳过？降级？）
- Reflection 自己出错怎么发现（双 LLM 互查？还是只能靠人工 review）

欢迎在 Issues 里讨论。
