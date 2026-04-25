/**
 * ═══════════════════════════════════════════════════════════
 * Collector Base —— 采集器基类
 * ═══════════════════════════════════════════════════════════
 *
 * 每个具体的数据源实现 `fetch(windowStart, windowEnd)` 方法，
 * 返回统一结构：{ source, items: [{title, url, summary, date, tags, rawScore}] }
 *
 * 💡 设计参考：LangChain DocumentLoader 抽象
 */

const https = require('https');
const http = require('http');

const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36';

class BaseCollector {
    constructor(name) {
        this.name = name;
    }

    async fetch(windowStart, windowEnd) {
        throw new Error(`${this.name}: fetch() must be implemented`);
    }

    /**
     * 通用 HTTP GET（带 User-Agent、重定向、超时）
     */
    httpGet(url, extraHeaders = {}) {
        return new Promise((resolve, reject) => {
            const lib = url.startsWith('https') ? https : http;
            const options = {
                headers: {
                    'User-Agent': USER_AGENT,
                    'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
                    ...extraHeaders,
                },
                timeout: 15000,
            };
            lib.get(url, options, (res) => {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                    return this.httpGet(res.headers.location, extraHeaders).then(resolve).catch(reject);
                }
                let data = '';
                res.setEncoding('utf8');
                res.on('data', c => data += c);
                res.on('end', () => resolve({ status: res.statusCode, data }));
            }).on('error', reject).on('timeout', function() { this.destroy(new Error('timeout')); });
        });
    }

    /**
     * 判断时间戳是否在窗口内
     */
    inWindow(date, windowStart, windowEnd) {
        if (!date) return false;
        const d = date instanceof Date ? date : new Date(date);
        return d >= windowStart && d <= windowEnd;
    }

    formatDate(d) {
        const date = d instanceof Date ? d : new Date(d);
        return date.toISOString().substring(0, 10);
    }
}

module.exports = { BaseCollector };
