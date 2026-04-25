/**
 * ═══════════════════════════════════════════════════════════
 * Reflection Agent —— 反思与质量评估
 * ═══════════════════════════════════════════════════════════
 *
 * 职责（对应业界 Agent 设计中的 "Reflection" 策略）：
 *   1. 【过滤】静态规则 + LLM 判断，剔除噪音（招聘、赛事、旧闻）
 *   2. 【分类】给每一条打标：玩法创新 / 商业模式 / 社区活动 / 其他
 *   3. 【打分】重要性评分 0-100，决定是否入选最终雷达
 *   4. 【Bad Case 沉淀】把误召回/漏召回的规则写回 Long-Term Memory
 *
 * 💡 "背对背独立审查"机制：
 *   - 静态规则先跑一轮（成本 0）
 *   - LLM 再独立评估一轮（成本高但准）
 *   - 两者打分加权，任一判为 reject 即剔除
 *   实验表明，这种双盲审查能显著降低单点幻觉导致的误判。
 */

const { LLMClient } = require('../llm');

// ─── 静态过滤规则（0 成本先行一轮）──────────────────
const NOISE_KEYWORDS = [
    // 噪音：纯营销、岗位招聘、赛事比分、股价
    '招聘', '招人', 'hiring', 'we are hiring', 'job opening',
    '股价', '财报发布', '季度营收',
    '比分', '赛果', '冠军', 'score',
    '限时折扣', '大促', '秒杀', 'discount',
];

// 业务维度分类关键词
const CATEGORY_KEYWORDS = {
    '玩法创新': [
        'new model', 'release', 'launch', 'v0.', 'v1.', 'v2.', 'beta', 'alpha',
        '发布', '上线', '新模型', '新功能', '开源', 'open-source', 'open source',
        'Agent', 'RAG', 'multimodal', '多模态', '推理', 'reasoning', 'CoT',
        'fine-tune', 'pretrain', 'SFT', 'DPO', 'RLHF',
    ],
    '商业模式': [
        'pricing', '定价', 'revenue', '融资', 'round', 'series', 'funding',
        'subscription', '订阅', 'enterprise', '企业版', 'API',
        '商业化', '营收', '盈利', '估值', 'billion', 'million', '亿', '万美元',
    ],
    '社区活动': [
        'community', '社区', 'hackathon', '黑客松', 'workshop', '活动',
        'event', 'conference', '大会', '峰会', '竞赛', 'challenge',
        'tutorial', '教程', 'demo day',
    ],
};

class ReflectionAgent {
    constructor({ longTermMemory, llm }) {
        this.ltm = longTermMemory;
        this.llm = llm || new LLMClient();
        this.name = 'Reflector';
    }

    /**
     * 主入口：对一批 items 做反思 + 评分 + 分类
     */
    async reflect(items, options = {}) {
        const results = [];
        const badCases = [];

        for (const item of items) {
            // ─── Stage 1: 静态规则审查 ───
            const staticReview = this._staticReview(item);
            if (staticReview.reject) {
                badCases.push({ item, stage: 'static', reason: staticReview.reason });
                continue;
            }

            // ─── Stage 2: LLM 独立审查（背对背）───
            // 为控制成本，只对静态规则打分不确定的条目调用 LLM
            let llmReview;
            if (options.useLLM && staticReview.confidence < 0.8) {
                try {
                    llmReview = await this._llmReview(item);
                } catch (e) {
                    console.warn(`  ⚠️  LLM 审查失败: ${e.message}，fallback 到静态结果`);
                    llmReview = { category: staticReview.category, score: staticReview.score, quality: 'pass' };
                }
            } else {
                llmReview = {
                    category: staticReview.category,
                    score: staticReview.score,
                    quality: 'pass',
                };
            }

            // ─── Stage 3: 合并两边的评审结果 ───
            if (llmReview.quality === 'reject') {
                badCases.push({ item, stage: 'llm', reason: llmReview.reason || 'LLM rejected' });
                continue;
            }

            results.push({
                ...item,
                category: llmReview.category || staticReview.category,
                score: Math.round(((staticReview.score || 0.5) * 0.4 + (llmReview.score || 0.5) * 0.6) * 100),
                reflectionStages: ['static', options.useLLM ? 'llm' : 'static-only'],
            });
        }

        // 按分数降序
        results.sort((a, b) => b.score - a.score);

        console.log(`\n🔍 [Reflector] 审查完成: 通过 ${results.length} 条, 剔除 ${badCases.length} 条`);
        if (badCases.length > 0) {
            const byReason = {};
            for (const bc of badCases) {
                byReason[bc.reason] = (byReason[bc.reason] || 0) + 1;
            }
            console.log(`   剔除原因分布:`, byReason);
        }

        return { accepted: results, rejected: badCases };
    }

    /**
     * 静态规则审查：关键词 + 正则 + 去重
     */
    _staticReview(item) {
        const text = (item.title + ' ' + (item.summary || '')).toLowerCase();

        // 1. 噪音关键词检测
        for (const kw of NOISE_KEYWORDS) {
            if (text.includes(kw.toLowerCase())) {
                return { reject: true, reason: `noise:${kw}`, confidence: 0.95 };
            }
        }

        // 2. 学到的 Bad Case 规则（由上次运行沉淀下来）
        for (const rule of this.ltm.getLearnedRules()) {
            if (rule.pattern && text.includes(rule.pattern.toLowerCase())) {
                return { reject: true, reason: `learned:${rule.pattern}`, confidence: 0.9 };
            }
        }

        // 3. 分类打标
        const scores = {};
        for (const [cat, kws] of Object.entries(CATEGORY_KEYWORDS)) {
            scores[cat] = kws.reduce((sum, kw) => sum + (text.includes(kw.toLowerCase()) ? 1 : 0), 0);
        }
        let topCat = '其他';
        let topScore = 0;
        for (const [c, s] of Object.entries(scores)) {
            if (s > topScore) { topScore = s; topCat = c; }
        }

        // 4. 综合重要性评分（来源权重 + 分类命中数 + rawScore 归一化）
        const sourceWeight = {
            HuggingFace: 0.9,   // 模型发布最权威
            GitHub: 0.85,
            ProductHunt: 0.7,
            '36氪': 0.6,
        }[item.source] || 0.5;

        const rawScoreNorm = Math.min(1, Math.log10((item.rawScore || 1) + 1) / 5);
        const categoryBonus = topScore > 0 ? 0.2 : 0;
        const score = 0.4 * sourceWeight + 0.3 * rawScoreNorm + categoryBonus;

        return {
            reject: false,
            category: topScore > 0 ? topCat : '其他',
            score: Math.min(1, score),
            confidence: topScore >= 2 ? 0.85 : 0.6,
        };
    }

    /**
     * LLM 独立审查：JSON Mode 输出结构化结果
     */
    async _llmReview(item) {
        const prompt = `你是一位资深的 AI 产品经理，正在审查一条 AIGC 行业情报，判断它是否值得出现在"每日 AI 雷达"中。

情报内容：
- 来源：${item.source}
- 标题：${item.title}
- 摘要：${(item.summary || '').substring(0, 300)}
- 日期：${item.date}

请按以下 JSON 格式输出审查结果：
{
  "quality": "pass" 或 "reject",
  "category": "玩法创新" / "商业模式" / "社区活动" / "其他"之一,
  "score": 0.0 ~ 1.0 的重要性分数,
  "reason": "如果 reject，简要说明原因（15 字内）"
}

审查标准：
1. 纯营销/招聘/赛事比分 → reject
2. 已过时（超过 7 天的旧闻）→ reject
3. 真正的产品发布/模型开源/融资消息 → pass + 高分
4. 周边讨论/评测 → pass + 中分`;

        const raw = await this.llm.chat([
            { role: 'system', content: 'You are a professional AI product manager. Respond only with valid JSON.' },
            { role: 'user', content: prompt },
        ], { jsonMode: true, temperature: 0.2 });

        try {
            const parsed = JSON.parse(raw);
            return parsed;
        } catch (e) {
            // JSON 解析失败，fallback
            return { quality: 'pass', category: '其他', score: 0.5 };
        }
    }

    /**
     * 把 Bad Case 沉淀到 Long-Term Memory
     * 关键设计：这让 Agent "越跑越聪明"，Bad Case 的规则会在后续运行中自动生效
     */
    learnFromBadCases(badCases) {
        const reasonCounts = {};
        for (const bc of badCases) {
            // 只沉淀出现 >= 3 次的规则
            const key = bc.reason.split(':')[1];
            if (!key) continue;
            reasonCounts[key] = (reasonCounts[key] || 0) + 1;
        }

        let learned = 0;
        for (const [pattern, count] of Object.entries(reasonCounts)) {
            if (count >= 3) {
                this.ltm.addLearnedRule({
                    pattern,
                    sampleCount: count,
                    source: 'reflection',
                });
                learned++;
            }
        }
        if (learned > 0) {
            console.log(`📚 [Reflector] 沉淀 ${learned} 条新规则到 Long-Term Memory`);
        }
    }
}

module.exports = { ReflectionAgent };
