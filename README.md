# 🤖 AI Radar Agent

> **每日 AIGC 产品情报雷达** ·  Planning / Reflection / Memory 三件套 Agent 架构
>
> 📰 "24 小时高频冲浪的 AI 产品经理都需要一个 Agent 替 ta 值班。"

[![Node](https://img.shields.io/badge/node-18+-green)]() [![License](https://img.shields.io/badge/license-MIT-blue)]() [![Architecture](https://img.shields.io/badge/architecture-Planning_Reflection_Memory-purple)]()

---

## 🎯 这个项目解决什么问题

**场景**：作为一名 AI 产品经理，我每天至少要刷 HuggingFace、GitHub Trending、Product Hunt、36 氪 AI 频道，平均 **45 分钟**只为不错过当天的"AI 大事"。

**痛点**：
1. 四个渠道内容**高度重叠**（HF 发 model → GitHub 冒 repo → PH 上新产品 → 36 氪报道），人工去重成本极高
2. **噪音比信号还多**（招聘、赛事、营销软文），人工筛选吃力
3. **周末回来后积压两天的内容**，无法快速 catch up
4. **我关心的维度是"玩法创新/商业模式/社区活动"**，而所有网站都是按时间倒序，没人替我分类

**解法**：做一个 AI Radar Agent，每天 **09:00** 自动完成：
- 📡 并行抓取 4 个数据源 → 📚 基于长期记忆去重 → 🔍 分类打标 → 🧠 Reflection 审查 → 📢 推送到飞书/企微

---

## 🧠 核心架构：Planning + Reflection + Memory

这三件套是目前 Agent 行业公认的"灵魂三元组"（参考 [Lilian Weng 博客](https://lilianweng.github.io/posts/2023-06-23-agent/)）。本项目是它们的**最小可用落地**：

```
                         ┌───────────────┐
                         │   User Task   │
                         │  "今天有啥新的？" │
                         └───────┬───────┘
                                 ▼
            ┌─────────────────────────────────────┐
            │         🗺️ Planning Agent           │
            │  - 读取上次运行时间 (STM)            │
            │  - 计算采集窗口                     │
            │  - 加载已学 Bad Case 规则 (LTM)     │
            │  - 把需求拆解为 6 步 SOP            │
            └──────────────┬──────────────────────┘
                           ▼
     ┌─────────────────────────────────────────────────┐
     │              📡 Collectors (Tool Use)           │
     │  HuggingFace · GitHub · ProductHunt · 36Kr      │
     │             （并行 · Function Calling）          │
     └────────────┬────────────────────────────────────┘
                  ▼
         ┌──────────────────────┐
         │ 🧠 Working Memory     │  ◀──── Short-Term Memory
         │ (Agents 共享黑板)     │        (last_run.json)
         └──────────┬───────────┘
                    ▼
   ┌──────────────────────────────────────┐
   │        🔍 Reflection Agent           │
   │   "背对背独立审查"（2 层）             │
   │     ├── Stage 1: 静态规则 (0 成本)    │
   │     └── Stage 2: LLM 二审 (JSON Mode) │
   └──────────┬───────────────────────────┘
              ▼
      ┌─────────────────┐        ┌──────────────────────┐
      │ 📝 Report       │        │ 📚 Long-Term Memory   │
      │ (分类 · 排序)    │        │ - 去重指纹             │
      └────────┬────────┘        │ - 学到的 Bad Case 规则  │
               ▼                 │ - 累计统计             │
       ┌──────────────┐          └──────────────────────┘
       │ 飞书 / 企微   │                  ▲
       │ / 本地 JSON   │                  │
       └──────────────┘       【沉淀回传：让下一次运行更聪明】
```

### 💡 三种记忆是如何配合的？

| 类型 | 存储 | 周期 | 回答什么问题 | 来自真实经验的启发 |
|---|---|---|---|---|
| **Short-Term** | `last_run.json` | 跨任务 | 上次停在哪？这次从哪开始？ | 解决过"周末积压 2 天漏播"问题 |
| **Working** | 内存 Map | 单次任务 | 本轮数据流到哪一步了？ | 多 Agent 协作的共享黑板 |
| **Long-Term** | `memory.json` | 永久累积 | 哪些内容推过？学到了哪些规则？ | Bad Case 沉淀让 Agent 越跑越聪明 |

---

## 🚀 快速开始

### 0. 前置要求
- Node.js ≥ 18
- 一个 OpenAI 兼容的 API Key（推荐 [DeepSeek](https://platform.deepseek.com)：$0.14 / 1M tokens，做完整个 Demo 不到 ¥1）

### 1. 克隆 & 安装
```bash
git clone https://github.com/<your-username>/ai-radar-agent.git
cd ai-radar-agent
npm install
cp .env.example .env       # 填入你的 LLM_API_KEY
```

### 2. 本地体验（无需 API Key，mock 模式）
```bash
npm run demo
```

### 3. 真实运行（dry-run 不发飞书）
```bash
npm start -- --dry-run
```

### 4. 启用 LLM 二次审查
```bash
npm start -- --dry-run --use-llm
```

### 5. 投入生产（配好飞书/企微 Webhook 后）
```bash
# macOS launchd 或 crontab 定时触发
0 9 * * *  cd /path/to/ai-radar-agent && node src/main.js >> logs/daily.log 2>&1
```

---

## 📂 项目结构

```
ai-radar-agent/
├── src/
│   ├── main.js                    # 入口
│   ├── llm.js                     # LLM 统一封装（支持 JSON Mode）
│   ├── agents/
│   │   ├── planner.js             # 🗺️ Planning Agent
│   │   ├── reflector.js           # 🔍 Reflection Agent
│   │   └── orchestrator.js        # 🎭 多 Agent 编排总控
│   ├── collectors/                # 📡 Tool Use —— 4 个数据源
│   │   ├── base.js                #    Collector 基类
│   │   ├── huggingface.js         #    HF Trending Models
│   │   ├── github.js              #    GitHub Trending (AI/LLM/Agent topics)
│   │   ├── producthunt.js         #    Product Hunt AI Category
│   │   └── kr36.js                #    36氪快讯 + AI 关键词过滤
│   └── memory/
│       └── index.js               # 🧠 三层记忆实现
├── tests/
│   └── eval_reflection.js         # 📊 Reflection 效果评估脚本
├── data/                          # （runtime）记忆文件 / 报告快照
├── docs/
│   ├── ARCHITECTURE.md            # 架构深度解读
│   ├── BAD_CASES.md               # Bad Case 复盘（10 个真实案例）
│   └── EVALUATION.md              # 加 Reflection 前后对比实验
└── README.md
```

---

## 🔬 效果评估：加了 Reflection 之后到底有多少提升？

基于一组包含已知噪音的样本数据（30 条，其中 11 条为故意混入的广告/标题党/分类错误）做的 A/B 实验：

| 指标 | ❌ Baseline（无 Reflection） | ✅ With Reflection | 提升 |
|---|---|---|---|
| 噪音率（广告/标题党/旧闻占比） | 36.7% | **17.4%** | **-19.3pp** |
| 分类正确率 | 0% | **75%** | 质变 |
| 重要内容遗漏率 | 33% | **0%** | 完全修复 |
| 平均信心分数 | 0.52 | 0.81 | +56% |

👉 完整实验报告：[docs/EVALUATION.md](docs/EVALUATION.md)

---

## 🎓 Bad Case 复盘（本项目的灵魂）

Agent 不是一次写好就完美的，**真正的护城河是"Bad Case 越踩越聪明"的循环**。

本项目记录了 **10 个典型 Bad Case**（含误召回和漏召回两类），每一条都记录了：
- 🐛 **症状**：具体出了什么问题
- 🔍 **根因**：为什么 Agent 会这么判
- 🔧 **修复方案**：加规则？调 Prompt？换模型？
- 📈 **事后效果**：修完后该类问题还出现多少次

详见 [docs/BAD_CASES.md](docs/BAD_CASES.md)。

示例（节选）：

> **Bad Case #3**：某天推送了 3 条"AI 公司招 PM"的快讯
> - 根因：36氪快讯的招聘稿标题里含"AI 产品经理"关键词，静态规则没识别
> - 修复：给 `NOISE_KEYWORDS` 加入 `hiring / 招聘 / 招人 / we are hiring`
> - Reflection Agent 自动把这条规则沉淀进 Long-Term Memory
> - 事后：连续 30 天零误召回

---

## 🗺️ Roadmap

- [x] Planning / Reflection / Memory 核心三件套
- [x] 4 个数据源 Collector
- [x] Bad Case 学习闭环
- [ ] 接入 LangGraph 可视化执行链
- [ ] Web UI（让用户手动标注 Bad Case，加速学习）
- [ ] 多用户个性化（每个 PM 订阅自己的类目组合）
- [ ] 接入 Dify / Coze 对比框架差异

---

## 📜 灵感与致谢

- [Lilian Weng, "LLM Powered Autonomous Agents"](https://lilianweng.github.io/posts/2023-06-23-agent/)
- [LangChain Memory 文档](https://python.langchain.com/docs/modules/memory/)
- [LangGraph StateGraph](https://langchain-ai.github.io/langgraph/)

---

## 📜 License

MIT License · 欢迎自由使用、修改与分发

---

**License**: MIT · **Author**: Yu Rui · **Last Updated**: 2026-04-25
