import { describe, it, expect } from 'vitest';
import {
  parseErrorDisplay,
  formatHttpStatusError,
  classifyError,
  sanitizeErrorDetail,
} from './errorDisplay';

describe('parseErrorDisplay', () => {
  const opts = {
    fallbackSummary: '暂时未能获取回复，请检查网络连接或模型配置。',
    timeoutSummary: '模型响应超时，已自动停止。',
  };

  it('剥离外层请求失败与 HTTP 状态码后缀，保留完整原始信息为折叠详情', () => {
    const raw =
      '请求失败，请检查您的网络连接或 API 配置。错误信息: API Key 无效或已过期，请到设置里检查密钥（HTTP 401）：{"error":{"message":"Incorrect API key"}}';
    expect(parseErrorDisplay(raw, opts)).toEqual({
      summary: 'API Key 无效或已过期，请到设置里检查密钥',
      detail: raw,
    });
  });

  it('超时错误输出温和主摘要并将原文放入详情', () => {
    const raw = '请求超时：模型长时间无响应，已自动停止。';
    expect(parseErrorDisplay(raw, opts)).toEqual({
      summary: '模型响应超时，已自动停止。',
      detail: raw,
    });
  });

  it('简短纯文本错误不重复输出冗余详情', () => {
    expect(parseErrorDisplay('无法连接到本地服务', opts)).toEqual({
      summary: '无法连接到本地服务',
      detail: '',
    });
  });

  it('超长或原始 JSON 错误折叠至详情并回退兜底摘要', () => {
    const raw = '{"error":{"code":500,"detail":"' + 'x'.repeat(100) + '"}}';
    expect(parseErrorDisplay(raw, opts)).toEqual({
      summary: opts.fallbackSummary,
      detail: raw,
    });
  });
});

describe('formatHttpStatusError', () => {
  it('按常见 HTTP 状态码生成可读提示并提取 JSON 错误消息', () => {
    expect(formatHttpStatusError(401, '{"error":{"message":"bad key"}}')).toContain('API Key 无效或已过期');
    expect(formatHttpStatusError(401, '{"error":{"message":"bad key"}}')).toContain('bad key');
    expect(formatHttpStatusError(402, '{"message":"no balance"}')).toContain('账户余额不足');
    expect(formatHttpStatusError(403, '')).toContain('没有访问该模型的权限');
    expect(formatHttpStatusError(404, '')).toContain('找不到对应的模型或接口地址');
    expect(formatHttpStatusError(413, '')).toContain('体积过大');
    expect(formatHttpStatusError(429, '')).toContain('请求过于频繁');
    expect(formatHttpStatusError(502, 'Bad Gateway')).toContain('模型服务暂时不可用');
  });

  it('400 响应命中上下文超限时给出针对性提示', () => {
    const msg = formatHttpStatusError(400, '{"error":{"message":"maximum context length exceeded"}}');
    expect(msg).toContain('上下文长度超出模型限制');
    expect(msg).toContain('HTTP 400');
  });

  it('正确解包 Gemini 数组错误、Ollama 字符串错误并清理 HTML 网关页', () => {
    const gemini = formatHttpStatusError(
      429,
      '[{"error":{"code":429,"message":"Resource has been exhausted","status":"RESOURCE_EXHAUSTED"}}]'
    );
    expect(gemini).toContain('RESOURCE_EXHAUSTED');
    expect(gemini).toContain('Resource has been exhausted');

    const ollama = formatHttpStatusError(404, '{"error":"model \'qwen3:8b\' not found, try pulling it first"}');
    expect(ollama).toContain("model 'qwen3:8b' not found, try pulling it first");

    const html = formatHttpStatusError(502, '<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>');
    expect(html).toContain('502 Bad Gateway');
    expect(html).not.toContain('<html>');
  });
});

describe('sanitizeErrorDetail', () => {
  it('剥离重复中文前缀并对各厂商密钥片段打码脱敏', () => {
    const raw =
      'API Key 无效或已过期，请到设置里检查密钥（HTTP 401）：Incorrect API key provided: sk-proj-****9x2a and gsk_secretToken12345678';
    const detail = sanitizeErrorDetail(raw, 'API 密钥无效或已失效');
    expect(detail).not.toContain('请到设置里检查密钥');
    expect(detail).not.toContain('sk-proj-');
    expect(detail).not.toContain('gsk_secret');
    expect(detail).toContain('[REDACTED]');
  });
});

describe('classifyError', () => {
  const t = (key: string) => key;

  it('准确区分各类网络、模型与页面异常并给出对应主操作', () => {
    const cases = [
      [{ code: 'OFFLINE', message: 'offline' }, 'offline', 'retry', true],
      [new TypeError('Failed to fetch'), 'network', 'retry', true],
      [Object.assign(new Error('模型长时间无响应'), { name: 'TimeoutError' }), 'timeout', 'retry', true],
      ['API Key 无效（HTTP 401）：Incorrect API key', 'auth', 'settings', true],
      ['账户余额不足（HTTP 402）', 'quota', 'settings', true],
      ['请求过于频繁（HTTP 429）', 'rateLimit', 'retry', true],
      ['model_not_found (HTTP 404)', 'modelNotFound', 'settings', true],
      ['maximum context length exceeded', 'contextLength', 'new_chat', false],
      ['entity.too.large (HTTP 413)', 'payloadTooLarge', 'none', false],
      ['blocked by content_filter', 'contentFilter', 'retry', true],
      ['模型本次未返回任何内容', 'emptyResponse', 'retry', true],
      ['模型服务暂时不可用（HTTP 503）', 'server', 'retry', true],
      [Object.assign(new Error('quota'), { name: 'QuotaExceededError' }), 'storage', 'none', false],
      ['completely unexpected hiccup', 'unknown', 'retry', true],
    ] as const;

    for (const [input, expectedCategory, expectedAction, expectedRetry] of cases) {
      const res = classifyError(input, t);
      expect(res.category, String(input)).toBe(expectedCategory);
      expect(res.primaryAction, String(input)).toBe(expectedAction);
      expect(res.canRetry, String(input)).toBe(expectedRetry);
      expect(res.title).toBe(`err.${expectedCategory}.title`);
      expect(res.suggestion).toBe(`err.${expectedCategory}.suggestion`);
    }
  });

  it('准确识别八大主流大模型厂商的真实异构报错载荷', () => {
    // 1. Anthropic HTTP 400 余额不足 & 529 overloaded_error
    expect(
      classifyError(
        formatHttpStatusError(
          400,
          '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}'
        ),
        t
      )
    ).toMatchObject({ category: 'quota', primaryAction: 'settings', codeBadge: 'HTTP 400' });
    expect(
      classifyError('上游返回错误：[overloaded_error] Overloaded', t)
    ).toMatchObject({ category: 'server', primaryAction: 'retry' });

    // 2. Google Gemini 数组包裹 API_KEY_INVALID & RESOURCE_EXHAUSTED
    expect(
      classifyError(
        formatHttpStatusError(
          400,
          '[{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}]'
        ),
        t
      )
    ).toMatchObject({ category: 'auth', primaryAction: 'settings' });
    expect(
      classifyError(
        formatHttpStatusError(
          429,
          '[{"error":{"code":429,"message":"Resource has been exhausted","status":"RESOURCE_EXHAUSTED"}}]'
        ),
        t
      )
    ).toMatchObject({ category: 'rateLimit', primaryAction: 'retry' });

    // 3. DeepSeek 402 Insufficient Balance
    expect(
      classifyError(formatHttpStatusError(402, '{"error":{"message":"Insufficient Balance"}}'), t)
    ).toMatchObject({ category: 'quota', primaryAction: 'settings', codeBadge: 'HTTP 402' });

    // 4. 通义千问 DashScope DataInspectionFailed / Arrearage / Range of input length
    expect(
      classifyError(
        formatHttpStatusError(
          400,
          '{"error":{"code":"DataInspectionFailed","message":"Input data may contain inappropriate content."}}'
        ),
        t
      )
    ).toMatchObject({ category: 'contentFilter' });
    expect(
      classifyError(
        formatHttpStatusError(
          403,
          '{"error":{"code":"Arrearage","message":"Access denied, please make sure your account is in good standing."}}'
        ),
        t
      )
    ).toMatchObject({ category: 'quota', primaryAction: 'settings' });
    expect(
      classifyError(
        formatHttpStatusError(400, '{"error":{"message":"Range of input length should be [1, 30720]"}}'),
        t
      )
    ).toMatchObject({ category: 'contextLength', primaryAction: 'new_chat', canRetry: false });

    // 5. 智谱 GLM 429 1113 余额不足 & 400 1301 内容安全
    expect(
      classifyError(
        formatHttpStatusError(429, '{"error":{"code":"1113","message":"余额不足或无可用资源包,请充值。"}}'),
        t
      )
    ).toMatchObject({ category: 'quota', primaryAction: 'settings' });
    expect(
      classifyError(
        formatHttpStatusError(400, '{"error":{"code":"1301","message":"系统检测到输入或生成内容可能包含不安全或敏感内容"}}'),
        t
      )
    ).toMatchObject({ category: 'contentFilter' });

    // 6. OpenRouter 403 moderation & SSE 502 Provider returned error
    expect(
      classifyError(
        formatHttpStatusError(403, '{"error":{"code":403,"message":"Your input was flagged by moderation"}}'),
        t
      )
    ).toMatchObject({ category: 'contentFilter' });
    expect(
      classifyError('上游返回错误：[502] Provider returned error', t)
    ).toMatchObject({ category: 'server', codeBadge: 'HTTP 502' });

    // 7. Ollama 404 未拉取模型 & 500 内存不足
    expect(
      classifyError(
        formatHttpStatusError(404, '{"error":"model \'llama4:70b\' not found, try pulling it first"}'),
        t
      )
    ).toMatchObject({ category: 'modelNotFound', primaryAction: 'settings' });
    expect(
      classifyError(
        formatHttpStatusError(500, '{"error":"model requires more system memory (12.4 GiB) than is available (8.0 GiB)"}'),
        t
      )
    ).toMatchObject({ category: 'server', primaryAction: 'retry' });

    // 8. SiliconFlow 403 balance is insufficient & Moonshot 429 exceeded_current_quota
    expect(
      classifyError(
        formatHttpStatusError(403, '{"code":30001,"message":"Your account balance is insufficient. Please recharge."}'),
        t
      )
    ).toMatchObject({ category: 'quota', primaryAction: 'settings' });
    expect(
      classifyError(
        formatHttpStatusError(
          429,
          '{"error":{"message":"Your account is suspended due to insufficient balance","type":"exceeded_current_quota_error"}}'
        ),
        t
      )
    ).toMatchObject({ category: 'quota', primaryAction: 'settings' });

    // 9. xAI 429 available credits & 400 invalid API key
    expect(
      classifyError(
        formatHttpStatusError(
          429,
          '{"code":"Some resource has been exhausted","error":"Your team has either used all available credits or reached its monthly spending limit."}'
        ),
        t
      )
    ).toMatchObject({ category: 'quota', primaryAction: 'settings' });
    const xai400Auth = formatHttpStatusError(400, '{"error":"Incorrect API key provided: xai-badsecret123456"}');
    expect(xai400Auth).toContain('API Key 无效或已过期');
    expect(xai400Auth).not.toContain('xai-badsecret123456');

    // 10. Groq 400 model_decommissioned
    expect(
      classifyError(
        formatHttpStatusError(
          400,
          '{"error":{"message":"The model llama3-70b-8192 has been decommissioned","type":"invalid_request_error","code":"model_decommissioned"}}'
        ),
        t
      )
    ).toMatchObject({ category: 'modelNotFound', primaryAction: 'settings' });
  });

  it('返回语义 tone、状态码徽标与切换模型建议', () => {
    expect(classifyError('账户余额不足（HTTP 402）', t)).toMatchObject({
      category: 'quota',
      tone: 'amber',
      codeBadge: 'HTTP 402',
      showSwitchModel: true,
    });
    expect(classifyError({ code: 'OFFLINE', message: 'offline' }, t)).toMatchObject({
      category: 'offline',
      tone: 'slate',
      codeBadge: 'OFFLINE',
      showSwitchModel: false,
    });
    expect(classifyError('请求过于频繁（HTTP 429）', t)).toMatchObject({
      category: 'rateLimit',
      tone: 'amber',
      codeBadge: 'HTTP 429',
      showSwitchModel: true,
    });
    expect(classifyError(formatHttpStatusError(429, '{"error":{"message":"RPM limit"}}'), t)).toMatchObject({
      category: 'rateLimit',
      codeBadge: 'HTTP 429',
      primaryAction: 'retry',
    });
    expect(classifyError(formatHttpStatusError(429, '{"error":{"code":"insufficient_quota"}}'), t)).toMatchObject({
      category: 'quota',
      codeBadge: 'HTTP 429',
      primaryAction: 'settings',
    });
    expect(classifyError('API Key 无效（HTTP 401）', t)).toMatchObject({
      category: 'auth',
      tone: 'danger',
      codeBadge: 'HTTP 401',
      showSwitchModel: true,
    });
    expect(classifyError('模型服务暂时不可用（HTTP 503）', t)).toMatchObject({
      category: 'server',
      tone: 'danger',
      codeBadge: 'HTTP 503',
      showSwitchModel: true,
    });
  });
});
