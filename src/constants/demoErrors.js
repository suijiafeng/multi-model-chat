import { contentToText } from '../utils/attachments';

// 演示模式专用的异常卡片模拟规则：让用户在无真实 API Key 时也能直观体验
// 断网、额度不足、限流、密钥无效、超时、上下文超限、服务不可用、安全拦截等对话内恢复卡片。
const DEMO_ERROR_RULES = [
  {
    key: 'offline',
    match: /(?:模拟|演示|测试)\s*断网|(?:^|\s)(?:断网提示|离线提示)(?:\s|$)/i,
    partialText: '',
    errorMessage: '当前处于离线状态：网络已断开，无法连接到模型服务。',
  },
  {
    key: 'rateLimit',
    match: /(?:模拟|演示|测试)\s*(?:限流|429)|\b429\b/i,
    partialText: '正在为你整理对比表格，先输出前两项：',
    errorMessage:
      '请求过于频繁或配额已用尽，请稍后重试（HTTP 429）：{"error":{"message":"Rate limit reached for requests per min (RPM). Please retry after 5s."}}',
  },
  {
    key: 'auth',
    match: /(?:模拟|演示|测试)\s*(?:密钥|鉴权|401|403)|\b401\b/i,
    partialText: '',
    errorMessage:
      'API Key 无效或已过期，请到设置里检查密钥（HTTP 401）：{"error":{"message":"Incorrect API key provided: sk-demo****"}}',
  },
  {
    key: 'timeout',
    match: /(?:模拟|演示|测试)\s*超时/i,
    partialText: '已收到部分推理结果，但上游流停滞：',
    errorMessage: '请求超时：模型长时间无响应，已自动停止。',
  },
  {
    key: 'contextLength',
    match: /(?:模拟|演示|测试)\s*(?:上下文|超窗|超长)/i,
    partialText: '',
    errorMessage:
      '上下文长度超出模型限制，请新建对话或缩短上下文后重试（HTTP 400）：{"error":{"message":"This model maximum context length exceeded (128000 tokens)."}}',
  },
  {
    key: 'server',
    match: /(?:模拟|演示|测试)\s*(?:服务异常|崩溃|503|502)|\b503\b/i,
    partialText: '',
    errorMessage:
      '模型服务暂时不可用，请稍后重试（HTTP 503）：{"error":{"message":"Upstream provider overloaded, please retry shortly."}}',
  },
  {
    key: 'contentFilter',
    match: /(?:模拟|演示|测试)\s*(?:安全|拦截|审核)/i,
    partialText: '前面的分析已正常输出，后续部分被拦截。',
    errorMessage: '本次回复因触发平台内容安全策略被中止（content_filter），请调整提问后重试。',
  },
  {
    key: 'quota',
    match: /(?:模拟|演示|测试)\s*(?:额度|余额|欠费|402|异常)|\b402\b|异常提示演示/i,
    partialText:
      '已为你生成前半段回答（用来演示中断保留）。你还可以发送 `模拟断网`、`模拟限流`、`模拟401`、`模拟超时`、`模拟上下文`、`模拟503`、`模拟安全拦截` 查看其他异常卡片：',
    errorMessage:
      '账户余额不足，请前往平台充值（HTTP 402）：{"error":{"code":"insufficient_quota","message":"You exceeded your current quota, please check your plan and billing details."}}',
  },
];

export function matchDemoErrorScenario(messages = []) {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const text = contentToText(lastUser).trim();
  if (!text) return null;
  return DEMO_ERROR_RULES.find((rule) => rule.match.test(text)) || null;
}
