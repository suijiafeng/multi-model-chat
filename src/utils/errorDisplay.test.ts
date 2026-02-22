import { describe, it, expect } from 'vitest';
import { parseErrorDisplay, formatHttpStatusError, classifyError } from './errorDisplay';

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
});

describe('classifyError', () => {
  const t = (key: string) => key;

  it('准确区分各类网络、模型与页面异常并给出对应主操作', () => {
    const cases = [
      [{ code: 'OFFLINE', message: 'offline' }, 'offline', 'retry'],
      [new TypeError('Failed to fetch'), 'network', 'retry'],
      [Object.assign(new Error('模型长时间无响应'), { name: 'TimeoutError' }), 'timeout', 'retry'],
      ['API Key 无效（HTTP 401）：Incorrect API key', 'auth', 'settings'],
      ['账户余额不足（HTTP 402）', 'quota', 'settings'],
      ['请求过于频繁（HTTP 429）', 'rateLimit', 'retry'],
      ['model_not_found (HTTP 404)', 'modelNotFound', 'settings'],
      ['maximum context length exceeded', 'contextLength', 'new_chat'],
      ['entity.too.large (HTTP 413)', 'payloadTooLarge', 'none'],
      ['blocked by content_filter', 'contentFilter', 'retry'],
      ['模型本次未返回任何内容', 'emptyResponse', 'retry'],
      ['模型服务暂时不可用（HTTP 503）', 'server', 'retry'],
      [Object.assign(new Error('quota'), { name: 'QuotaExceededError' }), 'storage', 'none'],
      ['completely unexpected hiccup', 'unknown', 'retry'],
    ];

    for (const [input, expectedCategory, expectedAction] of cases) {
      const res = classifyError(input, t);
      expect(res.category, String(input)).toBe(expectedCategory);
      expect(res.primaryAction, String(input)).toBe(expectedAction);
      expect(res.title).toBe(`err.${expectedCategory}.title`);
      expect(res.suggestion).toBe(`err.${expectedCategory}.suggestion`);
    }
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
