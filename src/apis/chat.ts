import { providerRegistry } from './providers';
import i18n from '../locales/i18n';
import { getConfig, resolveProviderName } from '../store/llmConfig';
import { isImageGenerationModel } from '../../shared/llmProtocol';
import {
  buildExtractiveSummary,
  summaryBatches,
} from '../utils/contextCompression';
import { estimateTokens } from '../utils/context';
import type {
  ChatMessage,
  ChatTarget,
  ProviderCompleteParams,
  ProviderMode,
  StreamCallback,
} from '../types';
import { getErrorMessage } from '../types';
import type { BaseProvider } from './providers/base';

export const captureChatTarget = (model: string, profileId?: string): ChatTarget => {
  const providerName = resolveProviderName();
  const config = getConfig();
  const activeId = providerName === 'backend' ? config.backendActiveProfileId : config.activeProfileId;
  return { providerName, profileId: profileId ?? activeId ?? '', model };
};

export const generateChatCompletion = async (
  params: ProviderCompleteParams,
  callback: StreamCallback,
  signal?: AbortSignal
): Promise<void> => {
  try {
    const provider = providerRegistry.getProvider(params.providerName || resolveProviderName());
    await provider.complete(params, callback, signal);
  } catch (error: unknown) {
    const errName = error instanceof Error ? error.name : '';
    if (errName === 'AbortError') {
      console.log('请求被取消');
      return;
    }
    console.error('请求错误：', error);
    const errMsg = getErrorMessage(error);
    const message =
      errName === 'TimeoutError'
        ? i18n.t('requestTimeout', { msg: errMsg })
        : i18n.t('requestFailed', { msg: errMsg });
    callback(message, { isError: true });
    callback('[DONE]');
  }
};

const stripTitleMarkdown = (text: string): string =>
  text
    .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/(^|\s)\*([^\s*][^*]*?)\*(?=\s|$)/g, '$1$2')
    .replace(/`/g, '')
    .replace(/^["'「『《【“‘]+|["'」』》】”’]+$/g, '')
    .replace(/^(?:标题|title)\s*[:：]\s*/i, '')
    .replace(/^["'「『《【“‘]+|["'」』》】”’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const firstNonEmptyLine = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !/^(?:`{3,}|~{3,})[\w+-]*$/.test(line)) || '';

export const cleanGeneratedTitle = (raw: string): string =>
  stripTitleMarkdown(firstNonEmptyLine(raw)).slice(0, 30);

const fallbackTitle = (prompt?: string): string =>
  stripTitleMarkdown(firstNonEmptyLine(prompt || '')).slice(0, 20) || i18n.t('newChatTitle');

export interface GenerateTitleParams {
  model: string;
  prompt?: string;
  chat_id?: string | null;
  profileId?: string;
  providerName?: ProviderMode;
}

export interface GenerateTitleResult {
  statusText: string;
  data: {
    title: string;
    chat_id?: string | null;
    model: string;
  };
}

export const generateTitle = async (params: GenerateTitleParams): Promise<GenerateTitleResult> => {
  const { model, prompt, chat_id, profileId } = params;
  const buildTitleResult = (title: string): GenerateTitleResult => ({
    statusText: 'OK',
    data: { title, chat_id, model },
  });

  if (isImageGenerationModel(model)) {
    return buildTitleResult(fallbackTitle(prompt));
  }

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
        if (meta?.isReasoning) return;
        titleText += chunk;
      },
      AbortSignal.timeout(15000)
    );
    if (hadError) return buildTitleResult(fallbackTitle(prompt));
    const title = cleanGeneratedTitle(titleText);
    return buildTitleResult(title || fallbackTitle(prompt));
  } catch {
    return buildTitleResult(fallbackTitle(prompt));
  }
};

export interface GenerateContextSummaryParams {
  model?: string;
  providerName?: ProviderMode;
  profileId?: string;
  messagesToCompress?: ChatMessage[];
  existingSummary?: string;
  maxSummaryTokens?: number;
  contextTokens?: number;
  useLocal?: boolean;
  signal?: AbortSignal;
}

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
}: GenerateContextSummaryParams = {}): Promise<string> => {
  const lang = String(i18n.language || 'zh');
  if (useLocal) {
    return buildExtractiveSummary(messagesToCompress, existingSummary, lang);
  }

  const outputTokens = Math.min(maxSummaryTokens, Math.floor(contextTokens / 4));
  const budget = contextTokens - 256 - outputTokens - Math.max(outputTokens, estimateTokens(existingSummary));
  if (budget < 64) throw new Error(i18n.t('compressBudgetTooSmall'));
  const provider = providerRegistry.getProvider(providerName);
  let summary = existingSummary.trim();
  for (const transcript of summaryBatches(messagesToCompress, budget)) {
    signal?.throwIfAborted();
    summary = await summarizeBatch({
      provider,
      model,
      profileId,
      lang,
      transcript,
      existingSummary: summary,
      maxSummaryTokens: outputTokens,
      contextTokens,
      signal,
    });
  }
  if (!summary) throw new Error(i18n.t('compressEmptyResult'));
  return summary;
};

interface SummarizeBatchParams {
  provider: BaseProvider;
  model?: string;
  profileId?: string;
  lang: string;
  transcript: string;
  existingSummary: string;
  maxSummaryTokens: number;
  contextTokens: number;
  signal?: AbortSignal;
}

const summarizeBatch = async ({
  provider,
  model,
  profileId,
  lang,
  transcript,
  existingSummary,
  maxSummaryTokens,
  contextTokens,
  signal,
}: SummarizeBatchParams): Promise<string> => {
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
