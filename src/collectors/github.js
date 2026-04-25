/**
 * GitHub Trending Repositories Collector
 *
 * GitHub 官方没有 Trending API，但 search 接口可以按"近期创建+高 star"近似。
 * 这里用 search/repositories: created:>YYYY-MM-DD sort=stars
 */

const { BaseCollector } = require('./base');

class GitHubTrendingCollector extends BaseCollector {
    constructor() {
        super('GitHub');
    }

    async fetch(windowStart, windowEnd) {
        const items = [];
        try {
            // 近 14 天内创建 + AI 主题 + star 排序
            const sinceDate = new Date(Date.now() - 14 * 24 * 3600 * 1000)
                .toISOString().substring(0, 10);
            // 关键词：聚焦 AI / LLM / Agent 相关
            const q = `created:>${sinceDate} topic:ai OR topic:llm OR topic:agent OR topic:rag`;
            const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=30`;

            const headers = { 'Accept': 'application/vnd.github+json' };
            if (process.env.GITHUB_TOKEN) {
                headers['Authorization'] = `Bearer ${process.env.GITHUB_TOKEN}`;
            }
            const res = await this.httpGet(url, headers);
            const data = JSON.parse(res.data);

            for (const r of (data.items || [])) {
                const d = new Date(r.created_at);
                items.push({
                    source: this.name,
                    id: r.full_name,
                    title: r.full_name,
                    url: r.html_url,
                    summary: (r.description || '').substring(0, 200),
                    date: this.formatDate(d),
                    tags: r.topics || [],
                    rawScore: r.stargazers_count || 0,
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

module.exports = { GitHubTrendingCollector };
