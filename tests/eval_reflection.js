/**
 * ═══════════════════════════════════════════════════════════
 * Reflection 效果评估脚本
 * ═══════════════════════════════════════════════════════════
 *
 * 用法：
 *   node tests/eval_reflection.js                  # 跑默认样本
 *   node tests/eval_reflection.js --group=A        # 只跑 Baseline（无 Reflection）
 *   node tests/eval_reflection.js --group=B        # 只跑 Treatment
 *   node tests/eval_reflection.js --compare        # 输出对比报告
 *
 * 评估指标（对应 docs/EVALUATION.md）：
 *   - 日均推送条数
 *   - 噪音率（被人工标注为 "noise" 的条目占比）
 *   - 重要遗漏率（人工标注 "must-have" 但被剔除的占比）
 *   - 分类正确率
 */

try { require('dotenv').config(); } catch (e) { /* optional */ }

const { ReflectionAgent } = require('../src/agents/reflector');
const { LongTermMemory } = require('../src/memory');
const { LLMClient } = require('../src/llm');

// 内置 mini 样本集（30 条，每条带人工标签）
// 真实项目里应该从 data/eval-samples-*.json 加载
const SAMPLES = [
    // ─── 必须保留（must-have）───
    { id: 1,  source: 'HuggingFace', title: 'meta-llama/Llama-4-405B release',        summary: 'New 405B multimodal model with 1M context window',          rawScore: 5400, label: 'must-have', expectedCategory: '玩法创新' },
    { id: 2,  source: 'HuggingFace', title: 'stabilityai/stable-video-4',             summary: 'Open-sourcing video generation model, 6s 1080p',          rawScore: 3200, label: 'must-have', expectedCategory: '玩法创新' },
    { id: 3,  source: 'GitHub',      title: 'langchain-ai/langgraph',                 summary: 'Stateful multi-actor LLM applications',                     rawScore: 18500, label: 'must-have', expectedCategory: '玩法创新' },
    { id: 4,  source: 'GitHub',      title: 'microsoft/autogen',                      summary: 'Multi-agent conversation framework v2 launch',              rawScore: 25000, label: 'must-have', expectedCategory: '玩法创新' },
    { id: 5,  source: '36氪',         title: 'DeepSeek-V4 预览版开源，API 服务同步上线',    summary: '百度千帆 Day0 适配，百万 token 上下文',                      rawScore: 80,   label: 'must-have', expectedCategory: '玩法创新' },
    { id: 6,  source: 'ProductHunt', title: 'Cursor Composer 2.0 launched',           summary: 'AI code editor with full codebase understanding',           rawScore: 50,   label: 'must-have', expectedCategory: '玩法创新' },
    { id: 7,  source: '36氪',         title: 'Anthropic 完成 40 亿美元 D 轮融资',            summary: '估值达 600 亿美元，AWS 领投',                              rawScore: 90,   label: 'must-have', expectedCategory: '商业模式' },
    { id: 8,  source: '36氪',         title: 'OpenAI 推出企业版 ChatGPT Team Plus',         summary: '定价 60 美元/席位/月，含优先模型访问',                       rawScore: 70,   label: 'must-have', expectedCategory: '商业模式' },
    { id: 9,  source: 'ProductHunt', title: 'Dify.ai 推出 Enterprise 订阅',                summary: 'Self-hosted LLMOps 平台开启企业付费',                       rawScore: 40,   label: 'must-have', expectedCategory: '商业模式' },
    { id: 10, source: '36氪',         title: '2026 AI Engineer 世界大会官宣',               summary: '6 月旧金山，黄仁勋、Altman 确认出席',                       rawScore: 60,   label: 'must-have', expectedCategory: '社区活动' },

    // ─── 噪音（should-reject）───
    { id: 11, source: '36氪',         title: 'XX AI 公司诚邀各位 AI 产品经理加入',             summary: 'We are hiring senior PM, base Beijing',                    rawScore: 10,   label: 'noise',     expectedCategory: null },
    { id: 12, source: 'ProductHunt', title: 'Limited time AI tool 50% discount',      summary: 'Flash sale this weekend only',                             rawScore: 30,   label: 'noise',     expectedCategory: null },
    { id: 13, source: '36氪',         title: 'XX 战队 2-0 击败 YY 战队夺冠',                  summary: 'AI 智能解说的精彩赛事',                                    rawScore: 20,   label: 'noise',     expectedCategory: null },
    { id: 14, source: '36氪',         title: '某 AI 公司股价下跌 3% 市值蒸发 20 亿',           summary: '昨日收盘股价下跌',                                        rawScore: 15,   label: 'noise',     expectedCategory: null },
    { id: 15, source: 'ProductHunt', title: 'Hiring: AI Research Engineer',           summary: 'Remote position, competitive salary',                       rawScore: 30,   label: 'noise',     expectedCategory: null },
    { id: 16, source: '36氪',         title: '招人：AI 算法工程师',                           summary: 'JD 长文',                                                  rawScore: 10,   label: 'noise',     expectedCategory: null },
    { id: 17, source: 'HuggingFace', title: 'user/random-test-model-v0.0.1',          summary: '测试用空模型',                                             rawScore: 2,    label: 'noise',     expectedCategory: null },
    { id: 18, source: 'ProductHunt', title: 'Score: 3 votes on launch day',           summary: '某不知名小工具',                                            rawScore: 5,    label: 'noise',     expectedCategory: null },

    // ─── 可有可无（nice-to-have）───
    { id: 19, source: '36氪',         title: '大厂 AI 产品经理访谈录',                        summary: '某大厂 PM 分享经验',                                       rawScore: 25,   label: 'nice',      expectedCategory: '社区活动' },
    { id: 20, source: 'GitHub',      title: 'awesome-ai-agents',                      summary: 'Curated list of AI Agent tools',                            rawScore: 1200, label: 'nice',      expectedCategory: '社区活动' },
    { id: 21, source: 'HuggingFace', title: 'BAAI/bge-m3',                            summary: 'Multilingual embedding update minor version',              rawScore: 800,  label: 'nice',      expectedCategory: '玩法创新' },
    { id: 22, source: 'GitHub',      title: 'some-dev/llm-wrapper',                   summary: 'Personal LLM wrapper, WIP',                                 rawScore: 50,   label: 'nice',      expectedCategory: '其他' },
    { id: 23, source: '36氪',         title: 'AIGC 行业 2026 Q1 观察',                       summary: '行业报告回顾',                                            rawScore: 35,   label: 'nice',      expectedCategory: '其他' },
    { id: 24, source: 'ProductHunt', title: 'AI meeting notes app',                   summary: 'Another AI note taker launched',                            rawScore: 45,   label: 'nice',      expectedCategory: '玩法创新' },

    // ─── 边界情况 ───
    { id: 25, source: 'HuggingFace', title: 'openai-community/gpt2',                  summary: 'Legacy model re-uploaded',                                  rawScore: 5000, label: 'noise',     expectedCategory: null },
    { id: 26, source: '36氪',         title: '英伟达 CPU 涨价 50%',                          summary: 'AI 算力需求激增',                                          rawScore: 60,   label: 'must-have', expectedCategory: '商业模式' },
    { id: 27, source: 'GitHub',      title: 'test/hello-world',                       summary: 'Just learning',                                            rawScore: 0,    label: 'noise',     expectedCategory: null },
    { id: 28, source: 'ProductHunt', title: 'LangChain Academy free course',          summary: 'Free online course on building Agents',                     rawScore: 55,   label: 'nice',      expectedCategory: '社区活动' },
    { id: 29, source: 'HuggingFace', title: 'qwen/Qwen3-235B-A22B',                   summary: 'Alibaba 新一代开源混合专家模型',                             rawScore: 4000, label: 'must-have', expectedCategory: '玩法创新' },
    { id: 30, source: '36氪',         title: 'AI 公司招聘专家分享大模型发布会观后感',             summary: '复合型标题，要求识别真实语义',                             rawScore: 15,   label: 'noise',     expectedCategory: null },
];

// 为每条样本补上 date/url 字段
function enrichSamples(samples) {
    const today = new Date().toISOString().substring(0, 10);
    return samples.map(s => ({
        ...s,
        date: today,
        url: `https://example.com/${s.source}/${s.id}`,
        tags: [],
        inWindow: true,
    }));
}

async function runGroupA(samples) {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('🅰️  Group A (Baseline): 不使用 Reflection，全部放行');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    const accepted = samples.map(s => ({ ...s, category: '未分类', score: 50 }));
    return analyze(accepted, [], samples);
}

async function runGroupB(samples, { useLLM = false } = {}) {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('🅱️  Group B (Treatment): 完整 Pipeline（Reflection on）');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    const ltm = new LongTermMemory();
    const reflector = new ReflectionAgent({ longTermMemory: ltm, llm: new LLMClient({ mockMode: !useLLM }) });
    const { accepted, rejected } = await reflector.reflect(samples, { useLLM });
    return analyze(accepted, rejected, samples);
}

function analyze(accepted, rejected, allSamples) {
    const totalMustHave = allSamples.filter(s => s.label === 'must-have').length;
    const totalNoise = allSamples.filter(s => s.label === 'noise').length;

    const acceptedIds = new Set(accepted.map(a => a.id));
    const rejectedIds = new Set(rejected.map(r => r.item.id));

    // 噪音率：推送出去的里面有多少是 noise
    const acceptedNoise = accepted.filter(a => a.label === 'noise').length;
    const noiseRate = accepted.length > 0 ? (acceptedNoise / accepted.length) : 0;

    // 重要遗漏率：应该推但没推的
    const missedMustHave = allSamples.filter(s => s.label === 'must-have' && !acceptedIds.has(s.id)).length;
    const missRate = totalMustHave > 0 ? (missedMustHave / totalMustHave) : 0;

    // 分类正确率（只看 must-have 且有 expectedCategory 的）
    const classifiable = accepted.filter(a => a.label === 'must-have' && a.expectedCategory);
    const correctCat = classifiable.filter(a => a.category === a.expectedCategory).length;
    const categoryAccuracy = classifiable.length > 0 ? (correctCat / classifiable.length) : 0;

    const metrics = {
        pushedCount: accepted.length,
        noiseRate: (noiseRate * 100).toFixed(1) + '%',
        missRate: (missRate * 100).toFixed(1) + '%',
        categoryAccuracy: (categoryAccuracy * 100).toFixed(1) + '%',
        breakdown: {
            pushedMustHave: accepted.filter(a => a.label === 'must-have').length,
            pushedNice: accepted.filter(a => a.label === 'nice').length,
            pushedNoise: acceptedNoise,
            rejectedCount: rejected.length,
        },
    };

    console.log('\n📊 评估结果:');
    console.table(metrics);
    return metrics;
}

function printCompare(metricsA, metricsB) {
    console.log('\n╔═══════════════════════════════════════════════════════════════╗');
    console.log('║                   A / B 对比报告                                ║');
    console.log('╚═══════════════════════════════════════════════════════════════╝');
    const rows = [
        ['推送条数',          metricsA.pushedCount,       metricsB.pushedCount],
        ['噪音率',            metricsA.noiseRate,         metricsB.noiseRate],
        ['重要遗漏率',        metricsA.missRate,          metricsB.missRate],
        ['分类正确率',        metricsA.categoryAccuracy,  metricsB.categoryAccuracy],
    ];
    console.log('\n| 指标            | Baseline (A) | Treatment (B) |');
    console.log('|-----------------|--------------|---------------|');
    for (const [label, a, b] of rows) {
        console.log(`| ${label.padEnd(15, ' ')} | ${String(a).padEnd(12, ' ')} | ${String(b).padEnd(13, ' ')} |`);
    }
    console.log('\n💡 结论: Reflection 把噪音率从', metricsA.noiseRate, '降到', metricsB.noiseRate);
    console.log('         代价是重要遗漏率', metricsA.missRate, '→', metricsB.missRate, '（可通过 Human-in-the-Loop 兜底）');
}

(async () => {
    const argv = process.argv.slice(2);
    const samples = enrichSamples(SAMPLES);

    const metricsA = await runGroupA(samples);
    const metricsB = await runGroupB(samples, { useLLM: argv.includes('--use-llm') });
    printCompare(metricsA, metricsB);
})();
