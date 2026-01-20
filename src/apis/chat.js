import { providerRegistry } from './providers';
import i18n from '../locales/i18n';
// 演示/正式模式与 provider 的判断统一收敛在配置中心，这里只负责调用
import { getConfig, isDemoMode, resolveProviderName } from '../store/llmConfig';
import {
  buildExtractiveSummary,
  summaryBatches,
} from '../utils/contextCompression';
import { estimateTokens } from '../utils/context';

// 在用户提交时捕获路由，不保留密钥。创建会话、压缩、写库期间切换模型只影响下一次发送。
export const captureChatTarget = (model, profileId) => {
  const providerName = resolveProviderName();
  const config = getConfig();
  const activeId = providerName === 'backend' ? config.backendActiveProfileId : config.activeProfileId;
  return { providerName, profileId: profileId ?? activeId ?? '', model };
};

export const generateChatCompletion = async (params, callback, signal) => {
  try {
    const provider = providerRegistry.getProvider(params.providerName || resolveProviderName());
    await provider.complete(params, callback, signal);
  } catch (error) {
    if (error.name === 'AbortError') {
      console.log('请求被取消');
      return;
    }
    console.error('请求错误：', error);
    // 第二个参数标记这是错误文本，而不是模型的正常输出——
    // 调用方据此在气泡上做视觉区分（红色调 + 图标），不会和正常回复混为一谈。
    // TimeoutError 是 useChat 里的空闲看门狗主动中止时构造的，
    // 和"网络/配置问题"是两类不同的可能原因，分开提示更准确。
    const message =
      error.name === 'TimeoutError'
        ? i18n.t('requestTimeout', { msg: error.message })
        : i18n.t('requestFailed', { msg: error.message });
    callback(message, { isError: true });
    // provider 抛出异常时不会自己发出 [DONE]，这里补上，
    // 否则 useChat 里的流式状态（isStreaming/streamingRef）永远不会被正确清空。
    callback('[DONE]');
  }
};

// 标题兜底：直接截取用户首条消息的前 20 个字符
const fallbackTitle = (prompt) => (prompt || '').trim().slice(0, 20) || i18n.t('newChatTitle');

// 自动标题生成：不再依赖 Open-WebUI 形状的后端接口（本项目服务端并未实现，
// 后端模式下会 404），改为直接用当前配置的 provider 让模型起标题，
// 任何失败（网络、配置、模型输出为空）都回退到截断兜底，调用方无感知。
export const generateTitle = async (params) => {
  const { model, prompt, chat_id, profileId } = params;
  const buildTitleResult = (title) => ({ statusText: 'OK', data: { title, chat_id, model } });
  if (isDemoMode()) return buildTitleResult(fallbackTitle(prompt));

  try {
    const provider = providerRegistry.getProvider(params.providerName || resolveProviderName());
    let titleText = '';
    let hadError = false;
    const isEnglish = String(i18n.language || '').startsWith('en');
    const titlePrompt = isEnglish
      ? `Generate a concise title (max 6 words) for the conversation below. Output only the title without quotes or explanation:\n${(prompt || '').slice(0, 500)}`
      : `用不超过10个字为下面的对话起一个简短标题，只输出标题本身，不要引号和解释：\n${(prompt || '').slice(0, 500)}`;
    await provider.complete(
      {
        stream: true,
        think: false,
        model,
        ...(profileId !== undefined ? { profileId } : {}),
        options: { maxTokens: 60 },
        messages: [
          {
            role: 'user',
            content: titlePrompt,
          },
        ],
      },
      (chunk, meta) => {
        if (chunk === '[DONE]') return;
        if (meta?.isError) {
          hadError = true;
          return;
        }
        // 思考流不属于标题正文
        if (meta?.isReasoning) return;
        titleText += chunk;
      },
      AbortSignal.timeout(15000)
    );
    if (hadError) return buildTitleResult(fallbackTitle(prompt));
    const title = titleText
      .trim()
      .replace(/^["'「『《【]+|["'」』》】]+$/g, '')
      .slice(0, 30);
    return buildTitleResult(title || fallbackTitle(prompt));
  } catch {
    return buildTitleResult(fallbackTitle(prompt));
  }
};

/**
 * 压缩较早对话历史为简洁结构化摘要。
 * 演示模式或显式 useLocal=true 时走本地提取式摘要；真实模型模式下失败会抛错，避免覆盖原有摘要。
 */
export const generateContextSummary = async ({
  model,
  providerName = resolveProviderName(),
  profileId,
  messagesToCompress = [],
  existingSummary = '',
  maxSummaryTokens = 600,
  contextTokens = 8000,
  useLocal = false,
  signal,
} = {}) => {
  const lang = String(i18n.language || 'zh');
  if (useLocal || isDemoMode() || providerName === 'demo') {
    return buildExtractiveSummary(messagesToCompress, existingSummary, lang);
  }

  // 分批滚动总结。预留提示、已有摘要和本次输出的空间，任意一批失败都不推进边界。
  const outputTokens = Math.min(maxSummaryTokens, Math.floor(contextTokens / 4));
  const budget = contextTokens - 256 - outputTokens - Math.max(outputTokens, estimateTokens(existingSummary));
  if (budget < 64) throw new Error(i18n.t('compressBudgetTooSmall'));
  const provider = providerRegistry.getProvider(providerName);
  let summary = existingSummary.trim();
  for (const transcript of summaryBatches(messagesToCompress, budget)) {
    signal?.throwIfAborted();
    summary = await summarizeBatch({
      provider, model, profileId, lang, transcript, existingSummary: summary,
      maxSummaryTokens: outputTokens, contextTokens, signal,
    });
  }
  if (!summary) throw new Error(i18n.t('compressEmptyResult'));
  return summary;
};

const summarizeBatch = async ({
  provider, model, profileId, lang, transcript, existingSummary, maxSummaryTokens, contextTokens, signal,
}) => {
  const isEnglish = lang.startsWith('en');
  const prompt = isEnglish
    ? [
        'Compress the earlier conversation below into a concise factual summary so future turns (possibly on a different model) keep full context.',
        'Preserve: user goals, confirmed decisions, constraints, exact file paths/code identifiers/numbers, and open questions.',
        'Drop filler, greetings, and superseded drafts. Output plain bullet points only.',
        existingSummary ? `\nPrevious summary:\n${existingSummary}` : '',
        `\nNew turns to fold in:\n${transcript}`,
      ]
        .filter(Boolean)
        .join('\n')
    : [
        '请将以下较早的对话历史压缩为简洁、准确的事实摘要，确保后续轮次（含切换到其他模型后）仍保留完整上下文。',
        '必须保留：用户目标、已确认的结论与决策、硬性约束、精确的文件路径/代码标识符/关键数字、以及未解决的问题。',
        '去掉寒暄、重复铺垫与已被推翻的草稿。仅输出条列要点，不要添加开场白。',
        existingSummary ? `\n已有摘要：\n${existingSummary}` : '',
        `\n本次新增待压缩对话：\n${transcript}`,
      ]
        .filter(Boolean)
        .join('\n');

  if (estimateTokens(prompt) + maxSummaryTokens + 4 > contextTokens) {
    throw new Error(i18n.t('compressBudgetTooSmall'));
  }
  let summary = '';
  let errorDetail = '';
  const timeoutSignal = AbortSignal.timeout(45000);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  await provider.complete(
    {
      stream: true,
      think: false,
      model,
      ...(profileId !== undefined ? { profileId } : {}),
      options: { maxTokens: maxSummaryTokens, temperature: 0.2 },
      messages: [{ role: 'user', content: prompt }],
    },
    (chunk, meta) => {
      if (chunk === '[DONE]') return;
      if (meta?.isError) {
        errorDetail = errorDetail ? `${errorDetail}\n${chunk}` : String(chunk || '');
        return;
      }
      if (meta?.isReasoning) return;
      summary += chunk;
    },
    combinedSignal
  );

  combinedSignal.throwIfAborted();
  if (errorDetail) {
    throw new Error(errorDetail);
  }
  const cleaned = summary.trim();
  if (!cleaned) {
    throw new Error(i18n.t('compressEmptyResult'));
  }
  return cleaned;
};
