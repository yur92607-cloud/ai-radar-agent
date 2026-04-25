/**
 * ═══════════════════════════════════════════════════════════
 * Memory Layer —— 三层记忆管理
 * ═══════════════════════════════════════════════════════════
 *
 * 🧠 设计参考：LangChain ConversationBufferMemory + LangGraph Checkpointer
 *    以及业界主流 Agent 框架的三层记忆范式
 *
 * 三层设计：
 *   ┌─────────────────────────────────────────────────────┐
 *   │ ShortTermMemory  （短期记忆）                          │
 *   │   - 上次运行时间戳、本轮任务上下文                        │
 *   │   - 存储：内存 + last_run.json                        │
 *   │   - 生命周期：单次任务 + 跨任务继承 start 时间            │
 *   └─────────────────────────────────────────────────────┘
 *   ┌─────────────────────────────────────────────────────┐
 *   │ WorkingMemory    （工作记忆）                          │
 *   │   - 本轮采集到的所有 items，Agent 协作时的共享黑板        │
 *   │   - 存储：内存 Map                                    │
 *   │   - 生命周期：单次任务内                                │
 *   └─────────────────────────────────────────────────────┘
 *   ┌─────────────────────────────────────────────────────┐
 *   │ LongTermMemory   （长期记忆）                          │
 *   │   - 已推送过的内容指纹（去重）、Bad Case 学习规则          │
 *   │   - 存储：memory.json                                 │
 *   │   - 生命周期：跨任务累积                                │
 *   └─────────────────────────────────────────────────────┘
 *
 * 💡 为什么做三层？
 *   传统 Agent 常见问题："今天运行时不知道昨天推过什么 → 重复播报"
 *   本层设计解决：
 *     - 短期记忆 → 回答"上次任务停在哪"
 *     - 工作记忆 → 回答"本轮数据是什么"
 *     - 长期记忆 → 回答"哪些我已经告诉用户了""我学到了哪些 Bad Case"
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const LAST_RUN_FILE = path.join(DATA_DIR, 'last_run.json');
const MEMORY_FILE = path.join(DATA_DIR, 'memory.json');

function ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
}

// ─────────────────────────────────────────────
// ShortTermMemory —— 短期记忆：上次运行时间
// ─────────────────────────────────────────────
class ShortTermMemory {
    constructor() {
        ensureDataDir();
        this.lastRun = this._load();
    }

    _load() {
        try {
            if (fs.existsSync(LAST_RUN_FILE)) {
                return JSON.parse(fs.readFileSync(LAST_RUN_FILE, 'utf8'));
            }
        } catch (e) {
            console.warn(`⚠️  读取 short-term memory 失败: ${e.message}`);
        }
        return null;
    }

    getLastRunTime() {
        if (this.lastRun && this.lastRun.timestamp) {
            return new Date(this.lastRun.timestamp);
        }
        return null;
    }

    save(data) {
        try {
            fs.writeFileSync(
                LAST_RUN_FILE,
                JSON.stringify({ ...data, timestamp: new Date().toISOString() }, null, 2),
                'utf8'
            );
        } catch (e) {
            console.warn(`⚠️  保存 short-term memory 失败: ${e.message}`);
        }
    }
}

// ─────────────────────────────────────────────
// WorkingMemory —— 工作记忆：Agent 间共享黑板
// ─────────────────────────────────────────────
class WorkingMemory {
    constructor() {
        this.store = new Map();
    }

    set(key, value) {
        this.store.set(key, value);
    }

    get(key) {
        return this.store.get(key);
    }

    append(key, item) {
        if (!this.store.has(key)) this.store.set(key, []);
        this.store.get(key).push(item);
    }

    snapshot() {
        const obj = {};
        for (const [k, v] of this.store) obj[k] = v;
        return obj;
    }
}

// ─────────────────────────────────────────────
// LongTermMemory —— 长期记忆：去重指纹 + 学到的规则
// ─────────────────────────────────────────────
class LongTermMemory {
    constructor() {
        ensureDataDir();
        this.data = this._load();
    }

    _load() {
        try {
            if (fs.existsSync(MEMORY_FILE)) {
                return JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8'));
            }
        } catch (e) {
            console.warn(`⚠️  读取 long-term memory 失败: ${e.message}`);
        }
        return {
            seenFingerprints: {},    // { fingerprint: "2026-04-25" }
            learnedBadCasePatterns: [],  // 从 Reflection 沉淀下来的规则
            stats: { totalRuns: 0, totalItemsSeen: 0, totalItemsPushed: 0 },
        };
    }

    /**
     * 生成内容指纹：URL + 标题前 30 字符
     * 这样即使标题微调，也能识别为同一条
     */
    _fingerprint(item) {
        const base = (item.url || '') + '|' + (item.title || '').trim().substring(0, 30);
        return crypto.createHash('md5').update(base).digest('hex').substring(0, 16);
    }

    hasSeen(item) {
        return !!this.data.seenFingerprints[this._fingerprint(item)];
    }

    markSeen(item, date) {
        const fp = this._fingerprint(item);
        this.data.seenFingerprints[fp] = date || new Date().toISOString().substring(0, 10);
    }

    /**
     * 获取已学到的 Bad Case 规则（由 Reflection Agent 沉淀）
     * 这些规则会在下次运行时被 Planning Agent 加载到 Prompt 里
     */
    getLearnedRules() {
        return this.data.learnedBadCasePatterns;
    }

    addLearnedRule(rule) {
        // 去重
        if (!this.data.learnedBadCasePatterns.find(r => r.pattern === rule.pattern)) {
            this.data.learnedBadCasePatterns.push({
                ...rule,
                learnedAt: new Date().toISOString(),
            });
        }
    }

    /**
     * 周期性清理：只保留最近 90 天的指纹，避免 memory 无限膨胀
     */
    prune(keepDays = 90) {
        const cutoff = new Date(Date.now() - keepDays * 24 * 3600 * 1000)
            .toISOString().substring(0, 10);
        let removed = 0;
        for (const [fp, date] of Object.entries(this.data.seenFingerprints)) {
            if (date < cutoff) {
                delete this.data.seenFingerprints[fp];
                removed++;
            }
        }
        if (removed > 0) console.log(`🧹 清理过期指纹 ${removed} 条`);
    }

    updateStats(delta) {
        for (const [k, v] of Object.entries(delta)) {
            this.data.stats[k] = (this.data.stats[k] || 0) + v;
        }
    }

    save() {
        try {
            this.prune();
            fs.writeFileSync(MEMORY_FILE, JSON.stringify(this.data, null, 2), 'utf8');
        } catch (e) {
            console.warn(`⚠️  保存 long-term memory 失败: ${e.message}`);
        }
    }
}

module.exports = { ShortTermMemory, WorkingMemory, LongTermMemory };
