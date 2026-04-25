/**
 * ═══════════════════════════════════════════════════════════
 * Orchestrator Agent —— 多 Agent 编排总控
 * ═══════════════════════════════════════════════════════════
 *
 * 职责：把 Planner + Collectors + Reflector + Memory 串成完整 SOP
 *
 *  ┌─────────┐   ┌─────────────┐   ┌───────────┐   ┌──────────┐
 *  │ Planner │──▶│ Collectors  │──▶│ Reflector │──▶│ Reporter │
 *  └────┬────┘   └──────┬──────┘   └─────┬─────┘   └────┬─────┘
 *       │               │                 │              │
 *       ▼               ▼                 ▼              ▼
 *       └──────────────────── Memory ────────────────────┘
 *                    (Short / Working / Long)
 *
 * 💡 设计参考：LangGraph StateGraph 的线性编排风格
 */

const { PlanningAgent } = require('./planner');
const { ReflectionAgent } = require('./reflector');
const { HuggingFaceCollector } = require('../collectors/huggingface');
const { GitHubTrendingCollector } = require('../collectors/github');
const { ProductHuntCollector } = require('../collectors/producthunt');
const { KR36Collector } = require('../collectors/kr36');
const { ShortTermMemory, WorkingMemory, LongTermMemory } = require('../memory');
const { LLMClient } = require('../llm');

class Orchestrator {
    constructor(options = {}) {
        // —— 初始化 Memory ——
        this.stm = new ShortTermMemory();
        this.wm = new WorkingMemory();
        this.ltm = new LongTermMemory();

        // —— 初始化 LLM ——
        this.llm = new LLMClient({ mockMode: options.mockMode });

        // —— 初始化 Agents ——
        this.planner = new PlanningAgent({
            shortTermMemory: this.stm,
            longTermMemory: this.ltm,
        });
        this.reflector = new ReflectionAgent({
            longTermMemory: this.ltm,
            llm: this.llm,
        });

        // —— 初始化 Tools（Collectors）——
        this.tools = [
            new HuggingFaceCollector(),
            new GitHubTrendingCollector(),
            new ProductHuntCollector(),
            new KR36Collector(),
        ];

        this.options = options;
    }

    /**
     * 主运行入口
     */
    async run() {
        console.log('╔══════════════════════════════════════════════════════╗');
        console.log('║       🤖  AI Radar Agent —— 每日 AIGC 产品雷达         ║');
        console.log('║       Powered by Planning / Reflection / Memory      ║');
        console.log('╚══════════════════════════════════════════════════════╝\n');

        // ─── Step 1: Planning ───
        const plan = await this.planner.plan(this.tools);
        this.wm.set('plan', plan);

        // ─── Step 2: Collect（并行调用 Tools）───
        console.log('━'.repeat(60));
        console.log('📡 [Orchestrator] Step 2/6: Collect —— 并行调用所有 Collector');
        console.log('━'.repeat(60));
        const collectResults = await Promise.all(
            this.tools.map(t =>
                t.fetch(plan.window.start, plan.window.end).catch(e => ({
                    source: t.name, items: [], error: e.message,
                }))
            )
        );

        let allItems = [];
        for (const r of collectResults) {
            allItems = allItems.concat((r.items || []).filter(i => i.inWindow));
        }
        this.wm.set('rawItems', allItems);
        console.log(`\n📊 共采集 ${allItems.length} 条窗口内数据`);

        // ─── Step 3: Dedupe（基于 Long-Term Memory 去重）───
        console.log('\n' + '━'.repeat(60));
        console.log('🔁 [Orchestrator] Step 3/6: Dedupe —— Long-Term Memory 去重');
        console.log('━'.repeat(60));
        const newItems = [];
        let duplicateCount = 0;
        for (const item of allItems) {
            if (this.ltm.hasSeen(item)) {
                duplicateCount++;
            } else {
                newItems.push(item);
            }
        }
        console.log(`   去重: ${duplicateCount} 条已推送过, ${newItems.length} 条新数据`);
        this.wm.set('newItems', newItems);

        // ─── Step 4: Reflect ───
        console.log('\n' + '━'.repeat(60));
        console.log('🔍 [Orchestrator] Step 4/6: Reflect —— 质量审查 + 分类打标');
        console.log('━'.repeat(60));
        const reflectResult = await this.reflector.reflect(newItems, {
            useLLM: !!this.options.useLLM,
        });
        this.wm.set('reflectedItems', reflectResult.accepted);
        this.wm.set('rejectedItems', reflectResult.rejected);

        // ─── Step 5: Report ───
        console.log('\n' + '━'.repeat(60));
        console.log('📝 [Orchestrator] Step 5/6: Report —— 生成 Radar 报告');
        console.log('━'.repeat(60));
        const report = this._buildReport(reflectResult.accepted, plan);
        this.wm.set('report', report);

        if (this.options.dryRun) {
            console.log('\n' + '─'.repeat(60));
            console.log(report);
            console.log('─'.repeat(60));
            console.log('\n⚠️  dry-run 模式，不推送到外部渠道');
        } else {
            await this._dispatch(report);
        }

        // 保存本地快照
        this._saveSnapshot(report, reflectResult);

        // ─── Step 6: Learn ───
        console.log('\n' + '━'.repeat(60));
        console.log('📚 [Orchestrator] Step 6/6: Learn —— 沉淀 Bad Case');
        console.log('━'.repeat(60));
        this.reflector.learnFromBadCases(reflectResult.rejected);

        // 标记已推送内容
        for (const item of reflectResult.accepted) {
            this.ltm.markSeen(item, plan.window.end.toISOString().substring(0, 10));
        }

        // 更新统计
        this.ltm.updateStats({
            totalRuns: 1,
            totalItemsSeen: allItems.length,
            totalItemsPushed: reflectResult.accepted.length,
        });

        // 持久化
        this.ltm.save();
        if (!this.options.dryRun) {
            this.stm.save({ taskId: plan.taskId });
        }

        console.log('\n╔══════════════════════════════════════════════════════╗');
        console.log('║  ✅  AI Radar 运行完成                                 ║');
        console.log(`║      推送 ${String(reflectResult.accepted.length).padStart(3)} 条 / 候选 ${String(newItems.length).padStart(3)} 条 / 剔除 ${String(reflectResult.rejected.length).padStart(3)} 条            ║`);
        console.log('╚══════════════════════════════════════════════════════╝');

        return { report, plan, reflectResult };
    }

    /**
     * 按类目组织报告（玩法创新 / 商业模式 / 社区活动 / 其他）
     */
    _buildReport(items, plan) {
        const date = plan.window.end.toISOString().substring(0, 10);
        const byCategory = { '玩法创新': [], '商业模式': [], '社区活动': [], '其他': [] };
        for (const item of items) {
            (byCategory[item.category] || byCategory['其他']).push(item);
        }

        const lines = [];
        lines.push(`🤖 AI Radar · 每日 AIGC 情报 · ${date}`);
        lines.push(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
        lines.push(`📊 本期统计：${items.length} 条精选内容（窗口跨 ${plan.daySpan} 天）`);
        lines.push('');

        const icons = { '玩法创新': '🚀', '商业模式': '💰', '社区活动': '🎉', '其他': '📰' };
        for (const cat of ['玩法创新', '商业模式', '社区活动', '其他']) {
            const catItems = byCategory[cat];
            if (catItems.length === 0) continue;
            lines.push(`${icons[cat]} ${cat} (${catItems.length})`);
            // 每类最多展示 5 条，按 score 已排序
            for (let i = 0; i < Math.min(5, catItems.length); i++) {
                const it = catItems[i];
                lines.push(`  ${i + 1}. [${it.source}] ${it.title}  ⭐${it.score}`);
                if (it.summary) {
                    lines.push(`     ${it.summary.substring(0, 80)}${it.summary.length > 80 ? '...' : ''}`);
                }
                lines.push(`     🔗 ${it.url}`);
            }
            lines.push('');
        }

        const stats = this.ltm.data.stats;
        lines.push(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
        lines.push(`🧠 Agent Memory: 已运行 ${stats.totalRuns + 1} 次 | 累计审查 ${stats.totalItemsSeen} 条 | 累计推送 ${stats.totalItemsPushed + items.length} 条`);
        lines.push(`📚 已学到 ${this.ltm.getLearnedRules().length} 条 Bad Case 规则`);

        return lines.join('\n');
    }

    /**
     * 分发到飞书/企微
     */
    async _dispatch(report) {
        const webhooks = [];
        if (process.env.FEISHU_WEBHOOK_URL) webhooks.push({ name: '飞书', url: process.env.FEISHU_WEBHOOK_URL, type: 'feishu' });
        if (process.env.WECOM_WEBHOOK_URL) webhooks.push({ name: '企业微信', url: process.env.WECOM_WEBHOOK_URL, type: 'wecom' });

        if (webhooks.length === 0) {
            console.log('ℹ️  未配置外部 Webhook，仅保存本地报告');
            console.log('\n' + '─'.repeat(60));
            console.log(report);
            console.log('─'.repeat(60));
            return;
        }

        const https = require('https');
        for (const hook of webhooks) {
            try {
                const payload = hook.type === 'feishu'
                    ? { msg_type: 'text', content: { text: report } }
                    : { msgtype: 'text', text: { content: report } };
                await this._httpPostJson(hook.url, payload);
                console.log(`✅ 推送到 ${hook.name} 成功`);
            } catch (e) {
                console.warn(`❌ 推送到 ${hook.name} 失败: ${e.message}`);
            }
        }
    }

    _httpPostJson(url, body) {
        const https = require('https');
        return new Promise((resolve, reject) => {
            const u = new URL(url);
            const payload = JSON.stringify(body);
            const req = https.request({
                hostname: u.hostname, path: u.pathname + u.search, method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
                timeout: 10000,
            }, (res) => {
                let data = '';
                res.on('data', c => data += c);
                res.on('end', () => resolve(data));
            });
            req.on('error', reject);
            req.write(payload);
            req.end();
        });
    }

    _saveSnapshot(report, reflectResult) {
        const fs = require('fs');
        const path = require('path');
        const dir = path.join(__dirname, '..', '..', 'data');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const ts = new Date().toISOString().replace(/[:.]/g, '-');
        fs.writeFileSync(path.join(dir, `report-${ts}.txt`), report, 'utf8');
        fs.writeFileSync(path.join(dir, `bad-cases-${ts}.json`), JSON.stringify(reflectResult.rejected, null, 2), 'utf8');
    }
}

module.exports = { Orchestrator };
