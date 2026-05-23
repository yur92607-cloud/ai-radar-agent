# AI Radar Agent

每日 AIGC 情报聚合的小工具，按 Planning / Reflection / Memory 三块拆分实现。

[![Node](https://img.shields.io/badge/node-18+-green)]() [![License](https://img.shields.io/badge/license-MIT-blue)]()

## 背景

我自己每天会刷 HuggingFace、GitHub Trending、Product Hunt、36 氪 AI 频道，时间比较碎，遇到的几个问题：

- 几个渠道的内容重叠度比较高，人工去重很费时间
- 招聘、赛事、营销稿这类噪音内容混在里面
- 周末两天累积下来，周一一次要补很多
- 我感兴趣的是玩法/商业模式/社区方向，但所有网站都是按时间倒序

所以做了这个小工具，每天 09:00 自动跑一次：并行抓 4 个数据源 → 去重 → 分类打标 → 二次审查 → 推到飞书/企微。

## 架构概览

```
                         ┌───────────────┐
                         │   User Task   │
                         └───────┬───────┘
                                 ▼
            ┌─────────────────────────────────────┐
            │            Planning Agent           │
            │  - 读取上次运行时间                  │
            │  - 计算采集窗口                      │
            │  - 加载已学规则                      │
            │  - 拆解为 6 步流程                   │
            └──────────────┬──────────────────────┘
                           ▼
     ┌─────────────────────────────────────────────────┐
     │                   Collectors                    │
     │  HuggingFace · GitHub · ProductHunt · 36Kr      │
     │                  （并行抓取）                    │
     └────────────┬────────────────────────────────────┘
                  ▼
         ┌──────────────────────┐
         │   Working Memory     │ ◀──── Short-Term Memory
         │   （任务内共享）       │       (last_run.json)
         └──────────┬───────────┘
                    ▼
   ┌──────────────────────────────────────┐
   │          Reflection Agent            │
   │     ├── Stage 1: 静态规则             │
   │     └── Stage 2: LLM 二审 (JSON Mode) │
   └──────────┬───────────────────────────┘
              ▼
      ┌─────────────────┐        ┌──────────────────────┐
      │     Report      │        │  Long-Term Memory    │
      │   分类 · 排序    │        │  - 去重指纹           │
      └────────┬────────┘        │  - 学到的规则         │
               ▼                 │  - 累计统计           │
       ┌──────────────┐          └──────────────────────┘
       │ 飞书 / 企微  │                   ▲
       │ / 本地 JSON  │                   │
       └──────────────┘             沉淀到下一次运行
```

### 三种记忆的分工

| 类型 | 存储 | 周期 | 解决的问题 |
|---|---|---|---|
| Short-Term | `last_run.json` | 跨任务 | 上次跑到哪了，下次从哪接着 |
| Working | 内存 Map | 单次任务 | 任务内多步之间传数据 |
| Long-Term | `memory.json` | 永久 | 已推送内容指纹、学到的过滤规则 |

跨任务的 `last_run.json` 主要是为了解决周末积压（周五跑完后，周一开机要把周末的内容也补上）。

## 快速开始

### 0. 前置要求
- Node.js ≥ 18
- 一个 OpenAI 兼容的 API Key（我自己用的 [DeepSeek](https://platform.deepseek.com)）

### 1. 安装
```bash
git clone https://github.com/<your-username>/ai-radar-agent.git
cd ai-radar-agent
npm install
cp .env.example .env       # 填入 LLM_API_KEY
```

### 2. 本地体验（mock 模式，无需 API Key）
```bash
npm run demo
```

### 3. 真实运行（dry-run 不发飞书）
```bash
npm start -- --dry-run
```

### 4. 启用 LLM 二审
```bash
npm start -- --dry-run --use-llm
```

### 5. 定时运行
```bash
# crontab
0 9 * * *  cd /path/to/ai-radar-agent && node src/main.js >> logs/daily.log 2>&1
```

## 项目结构

```
ai-radar-agent/
├── src/
│   ├── main.js                    # 入口
│   ├── llm.js                     # LLM 封装（支持 JSON Mode）
│   ├── agents/
│   │   ├── planner.js             # Planning Agent
│   │   ├── reflector.js           # Reflection Agent
│   │   └── orchestrator.js        # 多 Agent 编排
│   ├── collectors/
│   │   ├── base.js                # Collector 基类
│   │   ├── huggingface.js
│   │   ├── github.js
│   │   ├── producthunt.js
│   │   └── kr36.js
│   └── memory/
│       └── index.js               # 三层记忆
├── tests/
│   └── eval_reflection.js         # Reflection 评估脚本
├── data/                          # 运行时记忆 / 报告快照
├── docs/
│   ├── ARCHITECTURE.md
│   ├── BAD_CASES.md
│   └── EVALUATION.md
└── README.md
```

## Reflection 效果对比

用一组带噪音样本（30 条，其中 11 条是混入的招聘/广告/分类错误）做了一组对比：

| 指标 | Baseline（无 Reflection） | With Reflection |
|---|---|---|
| 噪音率 | 36.7% | 17.4% |
| 分类正确率 | 0% | 75% |
| 重要内容遗漏率 | 33% | 0% |

完整数据见 [docs/EVALUATION.md](docs/EVALUATION.md)。

## Bad Case 记录

跑了一段时间之后，把遇到的问题都整理在 [docs/BAD_CASES.md](docs/BAD_CASES.md) 里，每条都包含症状、原因、修复方式、修复后的效果。比如：

> Bad Case #3：某天推送了 3 条"AI 公司招 PM"的快讯
> - 原因：36 氪快讯里有招聘稿标题含"AI 产品经理"，规则没识别
> - 修复：`NOISE_KEYWORDS` 加入 `hiring / 招聘 / 招人`
> - 效果：后续连续 30 天没再误召回这类内容

## Roadmap

- [x] Planning / Reflection / Memory 三块基本能力
- [x] 4 个数据源 Collector
- [x] Bad Case 学习闭环
- [ ] LangGraph 版本
- [ ] Web UI（手动标注，加速规则沉淀）
- [ ] 多用户订阅

## 参考

- [Lilian Weng, "LLM Powered Autonomous Agents"](https://lilianweng.github.io/posts/2023-06-23-agent/)
- [LangChain Memory 文档](https://python.langchain.com/docs/modules/memory/)
- [LangGraph](https://langchain-ai.github.io/langgraph/)

## License

MIT
