/**
 * HuggingFace Trending Models Collector
 * 官方 API：https://huggingface.co/api/models?sort=trending&limit=30
 *
 * 👉 这是 JD 里 "24 小时 HuggingFace 冲浪" 的硬证据
 */

const { BaseCollector } = require('./base');

class HuggingFaceCollector extends BaseCollector {
    constructor() {
        super('HuggingFace');
    }

    async fetch(windowStart, windowEnd) {
        const items = [];
        try {
            const url = 'https://huggingface.co/api/models?sort=trending&limit=30';
            const res = await this.httpGet(url);
            const list = JSON.parse(res.data);

            for (const m of list) {
                const createdAt = m.createdAt || m.lastModified;
                if (!createdAt) continue;
                const d = new Date(createdAt);

                // 流行度 = downloads + likes*100（likes 权重更高）
                const rawScore = (m.downloads || 0) + (m.likes || 0) * 100;

                items.push({
                    source: this.name,
                    id: m.id,
                    title: m.id,
                    url: `https://huggingface.co/${m.id}`,
                    summary: m.pipeline_tag ? `[${m.pipeline_tag}] tags: ${(m.tags || []).slice(0, 5).join(', ')}` : (m.tags || []).slice(0, 5).join(', '),
                    date: this.formatDate(d),
                    tags: m.tags || [],
                    rawScore,
                    inWindow: this.inWindow(d, windowStart, windowEnd),
                });
            }
            console.log(`[${this.name}] ✅ 抓取 ${items.length} 条（窗口内 ${items.filter(i => i.inWindow).length} 条）`);
        } catch (e) {
            console.warn(`[${this.name}] ❌ 采集失败: ${e.message}`);
        }
        return { source: this.name, items };
    }
}

module.exports = { HuggingFaceCollector };
