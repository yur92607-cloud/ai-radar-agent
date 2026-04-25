/**
 * 36氪 AI 频道 Collector（中文市场）
 *
 * 使用公开 RSS：https://36kr.com/feed-newsflash（快讯）
 * 或官网 HTML：https://36kr.com/information/AI
 *
 * 这里用快讯 RSS，全量抓取后按关键词过滤 AI 相关
 */

const { BaseCollector } = require('./base');

const AI_CN_KEYWORDS = [
    'AI', 'ai ', 'AIGC', '大模型', 'LLM', 'ChatGPT', 'Claude', 'Gemini',
    '智能体', 'Agent', '多模态', '视频生成', '文生图', '文生视频',
    'OpenAI', 'DeepSeek', 'Moonshot', 'Kimi', '豆包', '通义', '文心',
    'Anthropic', 'Meta', '英伟达', 'NVIDIA', '训练', '推理', 'GPT',
    'Sora', 'Midjourney', 'Stable Diffusion',
];

class KR36Collector extends BaseCollector {
    constructor() {
        super('36氪');
    }

    async fetch(windowStart, windowEnd) {
        const items = [];
        try {
            const url = 'https://36kr.com/feed-newsflash';
            const res = await this.httpGet(url);
            const xml = res.data;

            const itemRegex = /<item>([\s\S]*?)<\/item>/g;
            let m;
            while ((m = itemRegex.exec(xml)) !== null) {
                const block = m[1];
                const title = this._extractTag(block, 'title');
                const link = this._extractTag(block, 'link');
                const pubDate = this._extractTag(block, 'pubDate');
                const description = this._extractTag(block, 'description');
                if (!title || !pubDate) continue;

                // AI 关键词过滤
                const content = title + ' ' + description;
                const hit = AI_CN_KEYWORDS.some(kw => content.includes(kw));
                if (!hit) continue;

                const d = new Date(pubDate);
                items.push({
                    source: this.name,
                    id: link,
                    title,
                    url: link,
                    summary: this._stripHtml(description).substring(0, 200),
                    date: this.formatDate(d),
                    tags: ['36kr', 'ai-news'],
                    rawScore: 30,
                    inWindow: this.inWindow(d, windowStart, windowEnd),
                });
            }
            console.log(`[${this.name}] ✅ 抓取 ${items.length} 条（窗口内 ${items.filter(i => i.inWindow).length} 条）`);
        } catch (e) {
            console.warn(`[${this.name}] ❌ 采集失败: ${e.message}`);
        }
        return { source: this.name, items };
    }

    _extractTag(block, tag) {
        const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`));
        if (!m) return '';
        return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
    }

    _stripHtml(s) {
        return (s || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
    }
}

module.exports = { KR36Collector };
