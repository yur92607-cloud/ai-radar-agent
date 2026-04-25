/**
 * Product Hunt AI 类目 Collector
 *
 * 公开 RSS：https://www.producthunt.com/feed?category=artificial-intelligence
 */

const { BaseCollector } = require('./base');

class ProductHuntCollector extends BaseCollector {
    constructor() {
        super('ProductHunt');
    }

    async fetch(windowStart, windowEnd) {
        const items = [];
        try {
            const url = 'https://www.producthunt.com/feed?category=artificial-intelligence';
            const res = await this.httpGet(url);
            const xml = res.data;

            // 轻量 XML 解析（避免引入依赖）
            const itemRegex = /<item>([\s\S]*?)<\/item>/g;
            let m;
            while ((m = itemRegex.exec(xml)) !== null) {
                const block = m[1];
                const title = this._extractTag(block, 'title');
                const link = this._extractTag(block, 'link');
                const pubDate = this._extractTag(block, 'pubDate');
                const description = this._extractTag(block, 'description');
                if (!title || !pubDate) continue;
                const d = new Date(pubDate);

                items.push({
                    source: this.name,
                    id: link,
                    title,
                    url: link,
                    summary: this._stripHtml(description).substring(0, 200),
                    date: this.formatDate(d),
                    tags: ['product-hunt', 'ai'],
                    rawScore: 50,  // PH 无公开 upvote 数，用默认权重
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

module.exports = { ProductHuntCollector };
