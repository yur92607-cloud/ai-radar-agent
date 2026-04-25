# 🖼️ 架构图（Mermaid 源码）

> 把以下代码块复制到 [mermaid.live](https://mermaid.live) 可以直接导出 PNG/SVG 放到 README 顶部。
> GitHub README 也原生支持渲染 Mermaid，无需额外处理。

---

## 1. 整体架构图

```mermaid
flowchart TB
    User[["👤 AI PM 用户<br/>'今天有啥新的？'"]]

    subgraph Planning["🗺️ Planning Agent"]
        P1[读取 Short-Term Memory<br/>上次运行时间]
        P2[加载 Long-Term Memory<br/>已学 Bad Case 规则]
        P3[拆解为 6 步 SOP]
        P1 --> P2 --> P3
    end

    subgraph Collectors["📡 Tool Use · 并行"]
        HF[HuggingFace<br/>Trending Models]
        GH[GitHub<br/>AI/LLM/Agent Topics]
        PH[Product Hunt<br/>AI Category]
        KR[36 氪<br/>AI 快讯]
    end

    subgraph Reflection["🔍 Reflection Agent · 背对背独立审查"]
        direction LR
        R1[静态规则<br/>0 成本打底]
        R2[LLM JSON Mode<br/>二审不确定项]
        R1 -.互不知情.-> R2
    end

    subgraph Memory["🧠 三层记忆"]
        STM[(Short-Term<br/>last_run.json)]
        WM[(Working Memory<br/>内存共享黑板)]
        LTM[(Long-Term<br/>memory.json<br/>指纹 + Bad Case 规则)]
    end

    Report[📝 Radar Report<br/>分类 · 排序 · Top N]
    Dispatch[📢 飞书 / 企业微信 / 本地]

    User --> Planning
    Planning --> Collectors
    Collectors --> WM
    WM --> Reflection
    LTM -- 去重指纹 --> Reflection
    Reflection --> Report
    Report --> Dispatch
    Reflection -- Bad Case 沉淀 --> LTM
    Dispatch --> STM
    Reflection -. 已推送指纹 .-> LTM

    classDef agentStyle fill:#fff5e6,stroke:#d97706,stroke-width:2px;
    classDef memStyle fill:#e0f2fe,stroke:#0369a1,stroke-width:2px;
    classDef toolStyle fill:#f0fdf4,stroke:#16a34a,stroke-width:2px;

    class Planning,Reflection agentStyle;
    class STM,WM,LTM memStyle;
    class HF,GH,PH,KR toolStyle;
```

---

## 2. ReAct 思考链（Planning Agent 内部）

```mermaid
flowchart LR
    T1["Thought:<br/>上次运行是 36h 前<br/>(周末积压)"] --> A1["Action:<br/>窗口跨 36h<br/>pageSize=60"]
    A1 --> O1["Observation:<br/>采集 112 条"]
    O1 --> T2["Thought:<br/>数据量大<br/>需要更严格 Reflection"]
    T2 --> A2["Action:<br/>启用 LLM 二审"]
    A2 --> O2["Observation:<br/>通过 23 条<br/>剔除 89 条"]
```

---

## 3. Reflection 的"背对背"机制

```mermaid
sequenceDiagram
    participant I as Input Item
    participant S as 🔹 Static Rules
    participant L as 🔹 LLM Reviewer
    participant M as Merger

    par 两层独立审查
        I->>S: 直接评审
        S->>M: pass/reject + confidence
    and
        I->>L: 仅对 confidence 低的调用
        L->>M: JSON {quality, category, score, reason}
    end
    M-->>I: 任一明确 reject → 丢弃<br/>两者都 pass → 加权合并入选
```

---

## 4. Memory 的生命周期

```mermaid
stateDiagram-v2
    [*] --> ColdStart: 首次运行
    ColdStart --> Running: 创建 memory.json
    Running --> Collecting: 每次任务
    Collecting --> Dedup: 查 Long-Term 指纹
    Dedup --> Reflect: 新内容进入审查
    Reflect --> Learn: 沉淀 Bad Case 规则<br/>出现 ≥3 次即固化
    Learn --> Mark: 标记已推送指纹
    Mark --> SaveSTM: 写 Short-Term<br/>下次从这继续
    SaveSTM --> Running: 下次运行
    Running --> Prune: 每次清理 >90 天指纹
    Prune --> Running
```

---

## 5. 如何把这些图嵌入 README？

方法一（推荐）：**直接复制上面的代码块到 README.md**，GitHub 原生渲染。

方法二（效果更好）：
1. 打开 [mermaid.live](https://mermaid.live)
2. 粘贴代码
3. 右上角 `Actions` → `PNG` 下载
4. 放到 `docs/images/architecture.png`
5. 在 README 顶部加：
   ```markdown
   ![AI Radar Architecture](docs/images/architecture.png)
   ```

方法三（推荐）：用 [Excalidraw](https://excalidraw.com) 手绘一版，放到 README 顶部，让架构图更直观。
