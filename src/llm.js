/**
 * ═══════════════════════════════════════════════════════════
 * LLM Client —— 统一的大模型调用封装
 * ═══════════════════════════════════════════════════════════
 *
 * 兼容 OpenAI / DeepSeek / Moonshot / 通义千问 等 OpenAI 兼容接口。
 * 支持 JSON Mode（用于 Reflection 的结构化输出）与纯文本模式。
 *
 * 💡 为什么自己封装而不是直接用 openai SDK？
 *   - 减少依赖，让 demo 一键可跑
 *   - 每一次 LLM 调用的行为透明可控，方便调试
 *   - 便于做 Function Calling / JSON Mode 的自定义逻辑
 */

const https = require('https');

class LLMClient {
    constructor(config = {}) {
        this.baseURL = config.baseURL || process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1';
        this.apiKey = config.apiKey || process.env.LLM_API_KEY;
        this.model = config.model || process.env.LLM_MODEL || 'deepseek-chat';
        this.mockMode = config.mockMode || false;
    }

    /**
     * 聊天补全。参数与 OpenAI 对齐。
     * @param {Array<{role, content}>} messages
     * @param {Object} options { jsonMode, temperature, maxTokens }
     */
    async chat(messages, options = {}) {
        if (this.mockMode || !this.apiKey) {
            return this._mockResponse(messages, options);
        }

        const body = {
            model: this.model,
            messages: messages,
            temperature: options.temperature ?? 0.3,
            max_tokens: options.maxTokens ?? 1024,
        };
        if (options.jsonMode) {
            body.response_format = { type: 'json_object' };
        }

        const url = new URL(`${this.baseURL}/chat/completions`);
        const payload = JSON.stringify(body);

        return new Promise((resolve, reject) => {
            const req = https.request({
                hostname: url.hostname,
                path: url.pathname,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.apiKey}`,
                    'Content-Length': Buffer.byteLength(payload),
                },
                timeout: 30000,
            }, (res) => {
                let data = '';
                res.on('data', c => data += c);
                res.on('end', () => {
                    try {
                        const parsed = JSON.parse(data);
                        if (parsed.error) {
                            return reject(new Error(`LLM Error: ${parsed.error.message || JSON.stringify(parsed.error)}`));
                        }
                        const content = parsed.choices?.[0]?.message?.content ?? '';
                        resolve(content);
                    } catch (e) {
                        reject(new Error(`LLM 响应解析失败: ${e.message}\nRaw: ${data.substring(0, 200)}`));
                    }
                });
            });
            req.on('error', reject);
            req.on('timeout', () => reject(new Error('LLM request timeout')));
            req.write(payload);
            req.end();
        });
    }

    /**
     * Mock 模式：无 API Key 时返回模拟响应，便于本地体验
     */
    _mockResponse(messages, options) {
        const lastUser = messages[messages.length - 1]?.content || '';

        if (options.jsonMode) {
            // Reflection 场景的 mock
            if (lastUser.includes('分类') || lastUser.includes('classify')) {
                return JSON.stringify({
                    category: '玩法创新',
                    confidence: 0.85,
                    reason: '[Mock] 标题包含"新模型"等玩法关键词',
                });
            }
            if (lastUser.includes('评估') || lastUser.includes('reflect')) {
                return JSON.stringify({
                    quality: 'pass',
                    score: 0.9,
                    issues: [],
                });
            }
            return JSON.stringify({ result: '[Mock response]' });
        }
        return '[Mock] 这是一条模拟的 LLM 回复，请配置 LLM_API_KEY 后查看真实输出。';
    }
}

module.exports = { LLMClient };
