#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════
 * AI Radar Agent —— Entry Point
 * ═══════════════════════════════════════════════════════════
 *
 * Usage:
 *   node src/main.js                  # 正常运行
 *   node src/main.js --dry-run        # 不推送外部，只打印报告
 *   node src/main.js --dry-run --mock # 无 API Key 也能跑通全流程
 *   node src/main.js --use-llm        # 启用 LLM 二次审查（花 Token）
 */

// dotenv 可选：没装也能跑
try { require('dotenv').config(); } catch (e) { /* optional */ }
const { Orchestrator } = require('./agents/orchestrator');

const argv = process.argv.slice(2);
const options = {
    dryRun: argv.includes('--dry-run'),
    mockMode: argv.includes('--mock'),
    useLLM: argv.includes('--use-llm'),
};

(async () => {
    try {
        const agent = new Orchestrator(options);
        await agent.run();
    } catch (e) {
        console.error('\n❌ AI Radar Agent 运行失败:', e);
        process.exit(1);
    }
})();
