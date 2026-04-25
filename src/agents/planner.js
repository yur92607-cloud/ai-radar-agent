/**
 * ═══════════════════════════════════════════════════════════
 * Planning Agent —— 计划与任务分解
 * ═══════════════════════════════════════════════════════════
 *
 * 职责：
 *   1. 根据 ShortTermMemory 中的"上次运行时间"计算本次采集窗口
 *   2. 决定要调用哪些 Collector（Tool Use / Function Calling）
 *   3. 为每个 Collector 设置参数（pagesize 根据窗口跨度动态调整）
 *   4. 把整个流程拆解为精密 SOP（Standard Operating Procedure）
 *
 * 💡 设计参考：ReAct 思考链 + LangGraph State Machine
 *
 *  ┌─ Thought ─────────────────────────────┐
 *  │ 上次运行是 36 小时前（周末积压），     │
 *  │ 窗口应该跨 36h，每源 pagesize=60       │
 *  └────────────────────────────────────────┘
 *  ┌─ Action ──────────────────────────────┐
 *  │ 并行调用 [HF, GitHub, PH, 36kr]        │
 *  └────────────────────────────────────────┘
 *  ┌─ Observation ─────────────────────────┐
 *  │ 共采集 112 条，HF:30 GH:30 PH:25 36:27 │
 *  └────────────────────────────────────────┘
 */

class PlanningAgent {
    constructor({ shortTermMemory, longTermMemory }) {
        this.stm = shortTermMemory;
        this.ltm = longTermMemory;
        this.name = 'Planner';
    }

    /**
     * 生成本次任务的执行计划
     * @param {Array<BaseCollector>} availableTools 可调用的 Collector 工具
     */
    async plan(availableTools) {
        const now = new Date();
        const lastRun = this.stm.getLastRunTime();

        // —— Thought: 计算窗口 ——
        const windowHours = parseInt(process.env.TIME_WINDOW_HOURS || '24', 10);
        let windowStart;
        if (lastRun) {
            windowStart = lastRun;
            console.log(`🧠 [Planner] Thought: 上次运行于 ${lastRun.toISOString()}，从该时间继续`);
        } else {
            windowStart = new Date(now.getTime() - windowHours * 3600 * 1000);
            console.log(`🧠 [Planner] Thought: 首次运行，回溯 ${windowHours} 小时`);
        }

        // —— Thought: 根据窗口跨度决定 pagesize ——
        const daySpan = Math.max(1, Math.ceil((now - windowStart) / (24 * 3600 * 1000)));
        const basePageSize = parseInt(process.env.PAGE_SIZE || '30', 10);
        const pageSize = Math.min(100, basePageSize * daySpan);

        // —— Thought: 加载长期记忆中的 Bad Case 规则 ——
        const learnedRules = this.ltm.getLearnedRules();
        if (learnedRules.length > 0) {
            console.log(`🧠 [Planner] 从 Long-Term Memory 加载 ${learnedRules.length} 条历史 Bad Case 规则`);
        }

        const plan = {
            taskId: `radar-${now.toISOString().substring(0, 10)}-${now.getTime()}`,
            window: { start: windowStart, end: now },
            daySpan,
            pageSize,
            tools: availableTools.map(t => ({ name: t.name, strategy: 'parallel' })),
            learnedRules,
            steps: [
                { id: 1, name: 'collect',    desc: '并行调用所有数据源 Collector' },
                { id: 2, name: 'dedupe',     desc: '基于 Long-Term Memory 去重已推送内容' },
                { id: 3, name: 'reflect',    desc: 'Reflection Agent 做质量评估 + 分类打标' },
                { id: 4, name: 'summarize',  desc: '生成 Radar Report（按类目组织）' },
                { id: 5, name: 'dispatch',   desc: '分发到飞书/企微/本地文件' },
                { id: 6, name: 'learn',      desc: '沉淀 Bad Case 到 Long-Term Memory' },
            ],
        };

        console.log(`\n📋 [Planner] 任务计划生成完毕 (task=${plan.taskId})`);
        console.log(`   窗口: ${windowStart.toISOString()} → ${now.toISOString()} (跨 ${daySpan} 天)`);
        console.log(`   工具: ${plan.tools.map(t => t.name).join(', ')} (pagesize=${pageSize})`);
        console.log(`   SOP: ${plan.steps.map(s => s.name).join(' → ')}\n`);

        return plan;
    }
}

module.exports = { PlanningAgent };
