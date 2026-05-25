import { useState, useEffect, useLayoutEffect, useRef, useCallback, useReducer, useMemo } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  captureChatTarget,
  generateChatCompletion,
  generateTitle,
} from '../apis/chat';
import {
  saveMessageToDB,
  loadAllMessagesForSession,
  updateSessionTitle,
  touchSession,
  deleteMessageFromDB,
  editMessageAndTruncateInDB,
  duplicateSessionBranch,
  getSessionById,
} from '../store/db';
import { getConfig, isServerAccountSession, useLlmConfig } from '../store/llmConfig';
import { estimateTokens } from '../utils/context';
import {
  buildCompressionSlice,
  composeContextWithSummary,
  shouldInvalidateSummary,
} from '../utils/contextCompression';
import { buildUserContent } from '../utils/attachments';
import { isLikelyVisionModel } from '../utils/modelCapabilities';
import { toast } from '../utils/toast';
import i18n from '../locales/i18n';
import { EMPTY_COMPRESSION, readSummary, updateSessionSummary } from './sessionSummary';
import {
  extractVersionSnapshot,
  getActiveVersionIndex,
  getMessageVersions,
  popVersionAndRestore,
  pushNewMessageVersion,
  selectMessageVersion,
} from './chatVersions';
import {
  buildContinueConversation,
  isStaleSessionRequest,
  messagesReducer,
  toConversation,
  withSystemPrompt,
  type MessagesAction,
} from './chatReducer';
import { useSessionHistory } from './useSessionHistory';
import {
  getErrorMessage,
  getErrorStatus,
  isRecord,
  type ChatMessage,
  type ChatSession,
  type ChatTarget,
  type CompressionState,
  type ConversationMessage,
  type FileAttachment,
  type ImageAttachment,
  type MessageVersionSnapshot,
  type TokenUsage,
} from '../types';

export {
  extractVersionSnapshot,
  getActiveVersionIndex,
  getMessageVersions,
  popVersionAndRestore,
  pushNewMessageVersion,
  selectMessageVersion,
  buildContinueConversation,
  isStaleSessionRequest,
  messagesReducer,
  toConversation,
  withSystemPrompt,
  type MessagesAction,
};

const persistMessage = async (msg: ChatMessage, sessionId: string): Promise<boolean> => {
  try {
    await saveMessageToDB(msg, sessionId);
    return true;
  } catch (error: unknown) {
    console.error('Error persisting message:', error);
    const errName = error instanceof Error ? error.name : '';
    toast.warning(
      errName === 'QuotaExceededError'
        ? i18n.t('saveMessageQuotaExceeded')
        : isServerAccountSession()
          ? i18n.t('saveMessageServerFailed')
          : i18n.t('saveMessageLocalFailed')
    );
    return false;
  }
};

const NEW_CHAT_DRAFT_KEY = '__new__';
const MAX_SESSION_DRAFTS = 50;
const draftKeyFor = (id: string | undefined): string => id || NEW_CHAT_DRAFT_KEY;

interface PendingStream {
  messageId: string;
  sessionId: string;
  controller: AbortController;
  model: string;
  timestamp: string | null;
  versions: MessageVersionSnapshot[] | null;
  activeVersionIndex: number | null;
  previousVersionIndex: number | null;
  getContent: () => string;
  getReasoning: () => string;
  getThinkingMs: () => number;
  getImages?: () => ImageAttachment[];
  flush?: () => void;
}

interface RunCompletionParams {
  conversation: ConversationMessage[];
  aiMessageId: string;
  activeSessionId: string;
  existingText?: string;
  existingReasoning?: string;
  existingThinkingMs?: number;
  existingTimestamp?: string | null;
  baseVersions?: MessageVersionSnapshot[] | null;
  activeVersionIndex?: number | null;
  previousVersionIndex?: number | null;
  target?: ChatTarget;
  titlePrompt?: string | null;
  rawMessagesOverride?: ChatMessage[] | null;
  compressionOverride?: CompressionState | null;
}

export interface HandleChatCompletionExtras {
  images?: ImageAttachment[];
  attachments?: FileAttachment[];
  target?: ChatTarget;
  rawMessagesOverride?: ChatMessage[] | null;
  compressionOverride?: CompressionState | null;
  onAccepted?: () => void;
}

export interface RegenerateOptions {
  target?: ChatTarget;
  model?: string;
  profileId?: string;
  compressionOverride?: CompressionState | null;
}

export interface CompressContextOptions {
  useLocal?: boolean;
  silent?: boolean;
  target?: ChatTarget;
  editedText?: string;
}

export const useChat = (
  currentModel: string,
  sessionId: string | undefined,
  onSessionTouched?: () => void
) => {
  const [sessionTitle, setSessionTitle] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [compressionState, setCompressionState] = useState<CompressionState>(EMPTY_COMPRESSION);
  const [messages, dispatchMessages] = useReducer(messagesReducer, []);
  const llmConfig = useLlmConfig();
  const draftsRef = useRef<Map<string, string>>(new Map());
  const [input, setInputState] = useState('');
  const saveDraft = useCallback((key: string, value: string) => {
    const drafts = draftsRef.current;
    if (!value) {
      drafts.delete(key);
      return;
    }
    drafts.delete(key);
    drafts.set(key, value);
    while (drafts.size > MAX_SESSION_DRAFTS) {
      const oldestKey = drafts.keys().next().value;
      if (oldestKey === undefined) break;
      drafts.delete(oldestKey);
    }
  }, []);
  const [lang, setLang] = useState(() => i18n.language || 'zh');
  useEffect(() => {
    if (typeof i18n.on !== 'function') return undefined;
    const onLanguageChanged = (lng: string) => setLang(lng || 'zh');
    i18n.on('languageChanged', onLanguageChanged);
    return () => {
      i18n.off?.('languageChanged', onLanguageChanged);
    };
  }, []);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [canContinue, setCanContinue] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const sessionIdRef = useRef<string | undefined>(sessionId);
  const messagesRef = useRef<ChatMessage[]>(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const compressionRef = useRef<CompressionState>(EMPTY_COMPRESSION);
  const applySummary = useCallback((next: CompressionState) => {
    compressionRef.current = next;
    setCompressionState(next);
  }, []);
  const skipNextLoadRef = useRef<string | null>(null);
  const streamingRef = useRef<PendingStream | null>(null);
  const onSessionTouchedRef = useRef(onSessionTouched);
  useEffect(() => {
    onSessionTouchedRef.current = onSessionTouched;
  }, [onSessionTouched]);
  const systemPromptRef = useRef(systemPrompt);
  useEffect(() => {
    systemPromptRef.current = systemPrompt;
  }, [systemPrompt]);

  const loadVersionRef = useRef(0);
  const actionInFlightRef = useRef(false);

  const summaryRequestRef = useRef<AbortController | null>(null);
  const setInput = useCallback(
    (next: string | ((prev: string) => string)) => {
      setInputState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        saveDraft(draftKeyFor(sessionIdRef.current), resolved);
        return resolved;
      });
    },
    [saveDraft]
  );
  const setDraftForSession = useCallback(
    (targetSessionId: string | undefined, text: string) => {
      const key = draftKeyFor(targetSessionId);
      saveDraft(key, text);
      if (key === draftKeyFor(sessionIdRef.current)) {
        setInputState(text);
      }
    },
    [saveDraft]
  );
  useLayoutEffect(() => {
    sessionIdRef.current = sessionId;
    setInputState(draftsRef.current.get(draftKeyFor(sessionId)) || '');
    setIsCompressing(false);
    return () => {
      if (summaryRequestRef.current) {
        summaryRequestRef.current.abort();
        summaryRequestRef.current = null;
        actionInFlightRef.current = false;
      }
    };
  }, [sessionId]);

  const unsavedIdsRef = useRef<Set<string>>(new Set());
  const persistVisibleMessage = useCallback(async (message: ChatMessage, id: string): Promise<boolean> => {
    const saved = await persistMessage(message, id);
    if (sessionIdRef.current === id) {
      if (saved) unsavedIdsRef.current.delete(message.id);
      else unsavedIdsRef.current.add(message.id);
    }
    return saved;
  }, []);

  const replyWritesRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const saveReply = useCallback(
    (reply: ChatMessage, id: string): Promise<boolean> => {
      const writes = replyWritesRef.current;
      const previous = writes.get(id) || Promise.resolve(true);
      const write = previous.then(() => persistVisibleMessage(reply, id));
      writes.set(id, write);
      if (sessionIdRef.current === id && compressionRef.current.compressedUntilId === reply.id) {
        applySummary(EMPTY_COMPRESSION);
      }
      return write.finally(() => {
        if (writes.get(id) === write) writes.delete(id);
      });
    },
    [applySummary, persistVisibleMessage]
  );

  const abortAndPersistPending = useCallback(
    (pending: PendingStream | null) => {
      if (!pending) return;
      pending.flush?.();
      pending.controller?.abort();
      const partialText = pending.getContent();
      const partialReasoning = pending.getReasoning?.() || '';
      const partialThinkingMs = pending.getThinkingMs?.() || 0;
      const partialImages = pending.getImages?.() || [];
      if (partialText || partialReasoning || partialImages.length) {
        const baseVersions = Array.isArray(pending.versions) ? pending.versions : null;
        const versionIdx =
          baseVersions && typeof pending.activeVersionIndex === 'number'
            ? Math.max(0, Math.min(pending.activeVersionIndex, baseVersions.length - 1))
            : baseVersions
              ? baseVersions.length - 1
              : 0;
        const partialSnapshot: MessageVersionSnapshot = {
          text: partialText,
          reasoning: partialReasoning,
          thinkingMs: partialThinkingMs || null,
          model: pending.model || '',
          errorMessage: '',
          isError: false,
          interrupted: true,
          ...(partialImages.length ? { images: partialImages } : {}),
          usage: null,
        };
        const syncedVersions = baseVersions
          ? baseVersions.map((v, i) => (i === versionIdx ? partialSnapshot : v))
          : null;
        saveReply(
          {
            id: pending.messageId,
            text: partialText,
            ...(partialReasoning ? { reasoning: partialReasoning } : {}),
            ...(partialImages.length ? { images: partialImages } : {}),
            ...(partialThinkingMs ? { thinkingMs: partialThinkingMs } : {}),
            ...(pending.model ? { model: pending.model } : {}),
            ...(pending.timestamp ? { timestamp: pending.timestamp } : {}),
            ...(syncedVersions ? { versions: syncedVersions, activeVersionIndex: versionIdx } : {}),
            isUser: false,
            interrupted: true,
          },
          pending.sessionId
        )
          .then(() => touchSession(pending.sessionId))
          .then(() => onSessionTouchedRef.current?.())
          .catch((error: unknown) => console.error('Error saving partial message:', error));
      }
    },
    [saveReply]
  );

  const autoFollowRef = useRef(true);

  useEffect(() => {
    const pending = streamingRef.current;
    if (pending && pending.sessionId !== sessionId) {
      streamingRef.current = null;
      setIsStreaming(false);
      abortAndPersistPending(pending);
    }
    setCanContinue(false);
  }, [sessionId, abortAndPersistPending]);

  const {
    hasMore,
    isLoadingMore,
    loadError,
    initialLoaded,
    loadMoreMessages,
    retryLoadMessages,
  } = useSessionHistory({
    sessionId,
    messagesLength: messages.length,
    sessionIdRef,
    loadVersionRef,
    skipNextLoadRef,
    unsavedIdsRef,
    replyWritesRef,
    applySummary,
    setSessionTitle,
    setSystemPrompt,
    setCanContinue,
    dispatchMessages,
  });

  useEffect(() => {
    return () => {
      const pending = streamingRef.current;
      streamingRef.current = null;
      abortAndPersistPending(pending);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runCompletion = useCallback(
    async ({
      conversation,
      aiMessageId,
      activeSessionId,
      existingText = '',
      existingReasoning = '',
      existingThinkingMs = 0,
      existingTimestamp = null,
      baseVersions = null,
      activeVersionIndex = null,
      previousVersionIndex = null,
      target = captureChatTarget(currentModel),
      titlePrompt = null,
      rawMessagesOverride = null,
      compressionOverride = null,
    }: RunCompletionParams) => {
      if (streamingRef.current) {
        const stalePending = streamingRef.current;
        streamingRef.current = null;
        abortAndPersistPending(stalePending);
      }

      setIsStreaming(true);
      setCanContinue(false);

      const effectiveModel = target.model;
      let aiMessageContent = existingText;
      let aiReasoningContent = existingReasoning;
      let aiGeneratedImages: ImageAttachment[] = [];
      let aiErrorMessage = '';
      let hadError = false;
      let streamCapped = false;
      let capturedUsage: TokenUsage | null = null;
      let thinkingStartedAt: number | null = null;
      let thinkingMs = existingThinkingMs || 0;
      const startedAt = Date.now();
      const abortController = new AbortController();
      const finalizeThinkingDuration = () => {
        if (thinkingStartedAt !== null && thinkingMs === 0) {
          thinkingMs = Math.max(1000, Date.now() - thinkingStartedAt);
          dispatchMessages({ type: 'SET_META', id: aiMessageId, payload: { thinkingMs } });
        }
      };
      const {
        think,
        temperature,
        topP,
        maxTokens,
        reasoningEffort,
        contextTokens,
      } = getConfig();
      const savedCompression = compressionOverride || compressionRef.current;
      const activeCompression =
        savedCompression.compressedUntilId === aiMessageId
          ? EMPTY_COMPRESSION
          : savedCompression;
      const trimStats = composeContextWithSummary({
        systemPrompt: systemPromptRef.current,
        contextSummary: activeCompression.contextSummary,
        compressedUntilId: activeCompression.compressedUntilId,
        compressedCount: activeCompression.compressedCount,
        rawMessages: rawMessagesOverride ?? messagesRef.current,
        conversation,
        maxTokens: contextTokens,
        lang: i18n.language,
      });
      streamingRef.current = {
        messageId: aiMessageId,
        sessionId: activeSessionId,
        controller: abortController,
        model: effectiveModel,
        timestamp: existingTimestamp,
        versions: baseVersions,
        activeVersionIndex,
        previousVersionIndex,
        getContent: () => aiMessageContent,
        getReasoning: () => aiReasoningContent,
        getThinkingMs: () =>
          thinkingMs || (thinkingStartedAt !== null ? Math.max(1000, Date.now() - thinkingStartedAt) : 0),
        getImages: () => aiGeneratedImages,
      };
      const isCurrent = () => streamingRef.current?.controller === abortController;

      let pendingChunk = '';
      let pendingReasoningChunk = '';
      let flushTimer: number | null = null;
      const flushPending = () => {
        if (flushTimer !== null) window.clearTimeout(flushTimer);
        flushTimer = null;
        if (pendingReasoningChunk) {
          const toFlush = pendingReasoningChunk;
          pendingReasoningChunk = '';
          dispatchMessages({ type: 'UPDATE_REASONING', id: aiMessageId, payload: toFlush });
        }
        if (pendingChunk) {
          const toFlush = pendingChunk;
          pendingChunk = '';
          dispatchMessages({ type: 'UPDATE_MESSAGE', id: aiMessageId, payload: toFlush });
        }
      };
      streamingRef.current.flush = flushPending;
      const scheduleFlush = () => {
        if (flushTimer !== null) return;
        flushTimer = window.setTimeout(flushPending, 50);
      };

      const FIRST_CHUNK_TIMEOUT_MS = think ? 90000 : 60000;
      const STREAM_STALL_TIMEOUT_MS = 45000;
      const triggerStallAbort = () =>
        abortController.abort(new DOMException('模型长时间无响应', 'TimeoutError'));
      let stallTimer = window.setTimeout(triggerStallAbort, FIRST_CHUNK_TIMEOUT_MS);
      const resetStallTimer = () => {
        window.clearTimeout(stallTimer);
        stallTimer = window.setTimeout(triggerStallAbort, STREAM_STALL_TIMEOUT_MS);
      };

      try {
        await generateChatCompletion(
          {
            stream: true,
            ...target,
            messages: trimStats.messages,
            options: { temperature, topP, maxTokens, reasoningEffort },
            think,
            session_id: activeSessionId,
            chat_id: activeSessionId,
            id: uuidv4(),
          },
          async (chunk, meta) => {
            if (!isCurrent() || streamCapped) return;
            if (chunk === '[DONE]') {
              window.clearTimeout(stallTimer);
              flushPending();
              setIsStreaming(false);
              streamingRef.current = null;

              const durationMs = Date.now() - startedAt;
              const estOut = estimateTokens(aiMessageContent);
              const finalUsage: TokenUsage | null = hadError
                ? null
                : capturedUsage
                  ? { ...capturedUsage, durationMs }
                  : aiMessageContent
                    ? {
                        promptTokens: trimStats.keptTokens,
                        completionTokens: estOut,
                        totalTokens: trimStats.keptTokens + estOut,
                        estimated: true,
                        durationMs,
                      }
                    : null;

              if (finalUsage) {
                dispatchMessages({ type: 'SET_USAGE', id: aiMessageId, payload: finalUsage });
              }

              finalizeThinkingDuration();
              if (effectiveModel || thinkingMs) {
                dispatchMessages({
                  type: 'SET_META',
                  id: aiMessageId,
                  payload: {
                    ...(effectiveModel ? { model: effectiveModel } : {}),
                    ...(thinkingMs ? { thinkingMs } : {}),
                  },
                });
              }

              if (!hadError && !aiMessageContent.trim() && !aiReasoningContent.trim() && aiGeneratedImages.length === 0) {
                hadError = true;
                aiErrorMessage = i18n.t('errorEmptyResponse');
                dispatchMessages({ type: 'APPEND_ERROR', id: aiMessageId, payload: aiErrorMessage });
              }

              const hasPartialAfterError = hadError && Boolean(aiMessageContent.trim());
              if (hasPartialAfterError) {
                setCanContinue(true);
              }

              const finalSnapshot: MessageVersionSnapshot = {
                text: aiMessageContent,
                reasoning: aiReasoningContent,
                thinkingMs: thinkingMs || null,
                model: effectiveModel || '',
                errorMessage: aiErrorMessage || '',
                isError: hadError,
                interrupted: hasPartialAfterError,
                ...(aiGeneratedImages.length ? { images: aiGeneratedImages } : {}),
                usage: finalUsage || null,
              };
              const targetIdx =
                Array.isArray(baseVersions) && typeof activeVersionIndex === 'number'
                  ? Math.max(0, Math.min(activeVersionIndex, baseVersions.length - 1))
                  : Array.isArray(baseVersions)
                    ? baseVersions.length - 1
                    : 0;
              const persistedVersions = Array.isArray(baseVersions)
                ? baseVersions.map((v, i) => (i === targetIdx ? finalSnapshot : v))
                : null;

              await saveReply(
                {
                  id: aiMessageId,
                  text: aiMessageContent,
                  ...(aiReasoningContent ? { reasoning: aiReasoningContent } : {}),
                  ...(aiGeneratedImages.length ? { images: aiGeneratedImages } : {}),
                  ...(thinkingMs ? { thinkingMs } : {}),
                  ...(effectiveModel ? { model: effectiveModel } : {}),
                  ...(aiErrorMessage ? { errorMessage: aiErrorMessage } : {}),
                  ...(existingTimestamp ? { timestamp: existingTimestamp } : {}),
                  ...(persistedVersions
                    ? { versions: persistedVersions, activeVersionIndex: targetIdx }
                    : {}),
                  isUser: false,
                  isError: hadError,
                  interrupted: hasPartialAfterError,
                  ...(finalUsage ? { usage: finalUsage } : {}),
                },
                activeSessionId
              );
              await touchSession(activeSessionId).catch(() => {});

              if (titlePrompt) {
                try {
                  const titleResponse = await generateTitle({
                    ...target,
                    prompt: titlePrompt,
                    chat_id: activeSessionId,
                  });
                  const nested = isRecord(titleResponse?.data) ? titleResponse.data : null;
                  const nextTitle =
                    (typeof nested?.title === 'string' && nested.title) ||
                    titlePrompt.trim().slice(0, 20);

                  if (nextTitle) {
                    await updateSessionTitle(activeSessionId, nextTitle);
                    if (sessionIdRef.current === activeSessionId) {
                      setSessionTitle(nextTitle);
                    }
                  }
                } catch (error: unknown) {
                  console.error('Error generating title:', error);
                }
              }
              onSessionTouchedRef.current?.();
              return;
            }

            if (meta?.isError) {
              window.clearTimeout(stallTimer);
              flushPending();
              hadError = true;
              aiErrorMessage = aiErrorMessage ? `${aiErrorMessage}\n${chunk}` : chunk;
              dispatchMessages({ type: 'APPEND_ERROR', id: aiMessageId, payload: chunk });
              return;
            }

            if (meta?.usage) {
              capturedUsage = meta.usage;
              return;
            }

            if (meta?.generatedImages?.length) {
              resetStallTimer();
              finalizeThinkingDuration();
              aiGeneratedImages = [...aiGeneratedImages, ...meta.generatedImages];
              dispatchMessages({ type: 'APPEND_IMAGES', id: aiMessageId, payload: meta.generatedImages });
              if (!chunk) return;
            }

            resetStallTimer();

            const MAX_STREAM_REASONING_CHARS = 150_000;
            const MAX_STREAM_TEXT_CHARS = 300_000;

            if (meta?.isReasoning) {
              if (thinkingStartedAt === null && thinkingMs === 0) {
                thinkingStartedAt = Date.now();
              }
              if (aiReasoningContent.length < MAX_STREAM_REASONING_CHARS) {
                const remain = MAX_STREAM_REASONING_CHARS - aiReasoningContent.length;
                const slice = chunk.length > remain ? chunk.slice(0, remain) : chunk;
                aiReasoningContent += slice;
                pendingReasoningChunk += slice;
                scheduleFlush();
              }
              return;
            }

            finalizeThinkingDuration();
            if (aiMessageContent.length + chunk.length > MAX_STREAM_TEXT_CHARS) {
              streamCapped = true;
              const remain = Math.max(0, MAX_STREAM_TEXT_CHARS - aiMessageContent.length);
              if (remain > 0) {
                const slice = chunk.slice(0, remain);
                aiMessageContent += slice;
                pendingChunk += slice;
              }
              window.clearTimeout(stallTimer);
              flushPending();
              hadError = true;
              const capNotice = i18n.t('streamLengthCapNotice');
              aiErrorMessage = aiErrorMessage ? `${aiErrorMessage}\n${capNotice}` : capNotice;
              dispatchMessages({ type: 'APPEND_ERROR', id: aiMessageId, payload: capNotice });
              setCanContinue(true);
              void saveReply(
                {
                  id: aiMessageId,
                  text: aiMessageContent,
                  ...(aiReasoningContent ? { reasoning: aiReasoningContent } : {}),
                  ...(thinkingMs ? { thinkingMs } : {}),
                  ...(effectiveModel ? { model: effectiveModel } : {}),
                  errorMessage: aiErrorMessage,
                  ...(existingTimestamp ? { timestamp: existingTimestamp } : {}),
                  isUser: false,
                  isError: true,
                  interrupted: true,
                },
                activeSessionId
              ).then(() => touchSession(activeSessionId)).catch(() => {});
              abortController.abort(new DOMException(capNotice, 'AbortError'));
              return;
            }
            aiMessageContent += chunk;
            pendingChunk += chunk;
            scheduleFlush();
          },
          abortController.signal
        );
      } catch (error: unknown) {
        if (!(error instanceof Error) || error.name !== 'AbortError') {
          console.error('Error generating chat completion:', error);
        }
      } finally {
        window.clearTimeout(stallTimer);
        if (isCurrent()) {
          flushPending();
          setIsStreaming(false);
          streamingRef.current = null;
        }
      }
    },
    [currentModel, abortAndPersistPending, saveReply]
  );

  const withActionLock = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    actionInFlightRef.current = true;
    try {
      return await fn();
    } finally {
      actionInFlightRef.current = false;
    }
  }, []);

  const handleChatCompletion = useCallback(
    async (
      inputText: string,
      conversation: ConversationMessage[],
      directSessionId?: string,
      extras: HandleChatCompletionExtras = {}
    ) => {
      if (actionInFlightRef.current || streamingRef.current) return;
      await withActionLock(async () => {
        if (directSessionId) {
          skipNextLoadRef.current = directSessionId;
          sessionIdRef.current = directSessionId;
          loadVersionRef.current += 1;
        }
        const activeSessionId = directSessionId || sessionIdRef.current;
        if (!activeSessionId) return;

        const target = extras.target || captureChatTarget(currentModel);
        const nowMs = Date.now();
        const userMessage: ChatMessage = {
          id: uuidv4(),
          text: inputText,
          isUser: true,
          timestamp: new Date(nowMs).toISOString(),
          ...(extras.images?.length ? { images: extras.images } : {}),
          ...(extras.attachments?.length ? { attachments: extras.attachments } : {}),
        };
        const aiMessage: ChatMessage = {
          id: uuidv4(),
          text: '',
          isUser: false,
          model: target.model,
          timestamp: new Date(nowMs + 1).toISOString(),
        };

        dispatchMessages({ type: 'ADD_MESSAGE', payload: userMessage });
        dispatchMessages({ type: 'ADD_MESSAGE', payload: aiMessage });
        if (directSessionId && draftsRef.current.get(NEW_CHAT_DRAFT_KEY) === inputText) {
          saveDraft(NEW_CHAT_DRAFT_KEY, '');
        }
        setInput((draft) => (draft === inputText ? '' : draft));
        extras.onAccepted?.();
        await persistVisibleMessage(userMessage, activeSessionId);

        if (sessionIdRef.current !== activeSessionId) return;

        await runCompletion({
          conversation,
          aiMessageId: aiMessage.id,
          activeSessionId,
          existingTimestamp: aiMessage.timestamp || null,
          target,
          rawMessagesOverride: extras.rawMessagesOverride ?? null,
          compressionOverride: extras.compressionOverride ?? null,
          titlePrompt: conversation.length === 1 ? inputText : null,
        });
      });
    },
    [runCompletion, currentModel, persistVisibleMessage, withActionLock, saveDraft, setInput]
  );

  const regenerate = useCallback(
    async (options?: RegenerateOptions) => {
      if (isStreaming || actionInFlightRef.current || streamingRef.current) return;
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId || messages.length === 0) return;

      const target =
        options?.target || captureChatTarget(options?.model || currentModel, options?.profileId);
      const compressionOverride =
        options && typeof options === 'object' && options.compressionOverride
          ? options.compressionOverride
          : null;
      const targetModel = target.model;

      await withActionLock(async () => {
        const last = messages.at(-1);
        if (!last) return;
        let aiMessageId: string;
        let contextMessages: ChatMessage[];
        let existingTimestamp: string | null = null;
        let baseVersions: MessageVersionSnapshot[] | null = null;
        let activeVersionIndex: number | null = null;
        let previousVersionIndex: number | null = null;

        if (!last.isUser) {
          aiMessageId = last.id;
          contextMessages = messages.slice(0, -1);
          existingTimestamp = last.timestamp || new Date().toISOString();
          const hasExistingBody = Boolean(
            (last.text || '').trim() || (last.reasoning || '').trim() || last.images?.length
          );
          if (hasExistingBody) {
            previousVersionIndex = getActiveVersionIndex(last);
            const nextMsg = pushNewMessageVersion(last, targetModel);
            baseVersions = nextMsg.versions ?? null;
            activeVersionIndex = nextMsg.activeVersionIndex ?? null;
            dispatchMessages({ type: 'PUSH_VERSION', id: last.id, model: targetModel });
          } else {
            dispatchMessages({ type: 'SET_TEXT', id: last.id, payload: '', model: targetModel });
          }
        } else {
          aiMessageId = uuidv4();
          contextMessages = messages;
          existingTimestamp = new Date().toISOString();
          dispatchMessages({
            type: 'ADD_MESSAGE',
            payload: {
              id: aiMessageId,
              text: '',
              isUser: false,
              model: targetModel,
              timestamp: existingTimestamp,
            },
          });
        }

        await runCompletion({
          conversation: toConversation(contextMessages, {
            stripImages: !isLikelyVisionModel(targetModel),
            keepLatestUserImages: true,
          }),
          aiMessageId,
          activeSessionId,
          existingTimestamp,
          baseVersions,
          activeVersionIndex,
          previousVersionIndex,
          target,
          rawMessagesOverride: contextMessages,
          ...(compressionOverride ? { compressionOverride } : {}),
        });
      });
    },
    [messages, isStreaming, runCompletion, currentModel, withActionLock]
  );

  const switchVersion = useCallback(
    async (messageId: string, nextIndex: number) => {
      if (isStreaming || actionInFlightRef.current || streamingRef.current) return;
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId) return;
      const target = messages.find((m) => m.id === messageId);
      if (!target || target.isUser) return;
      const updated = selectMessageVersion(target, nextIndex);
      if (updated === target || getActiveVersionIndex(updated) === getActiveVersionIndex(target)) return;

      const version = loadVersionRef.current;
      await withActionLock(async () => {
        await replyWritesRef.current.get(activeSessionId);
        if (version !== loadVersionRef.current || activeSessionId !== sessionIdRef.current) return;
        if (!(await persistMessage(updated, activeSessionId))) return;
        if (version !== loadVersionRef.current || activeSessionId !== sessionIdRef.current) return;
        if (shouldInvalidateSummary(messages, messageId, compressionRef.current.compressedUntilId)) {
          applySummary(EMPTY_COMPRESSION);
        }
        dispatchMessages({ type: 'SELECT_VERSION', id: messageId, index: nextIndex });
        if (messages.at(-1)?.id === messageId) {
          setCanContinue(Boolean(updated.interrupted && updated.text));
        }
      });
    },
    [messages, isStreaming, applySummary, withActionLock]
  );

  const branchFromMessage = useCallback(
    async (messageId: string): Promise<ChatSession | null> => {
      if (isStreaming || actionInFlightRef.current || streamingRef.current) return null;
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId) return null;
      const version = loadVersionRef.current;
      return (
        (await withActionLock(async () => {
          try {
            await replyWritesRef.current.get(activeSessionId);
            const [source, history] = await Promise.all([
              getSessionById(activeSessionId),
              loadAllMessagesForSession(activeSessionId),
            ]);
            if (version !== loadVersionRef.current || sessionIdRef.current !== activeSessionId) return null;
            const idx = history.findIndex((m) => m.id === messageId);
            if (!source || idx === -1) throw new Error(i18n.t('loadHistoryFailed'));
            const baseTitle = source?.title || i18n.t('newChatTitle');
            const suffix = i18n.t('branchTitleSuffix');
            const branchTitle = baseTitle.endsWith(suffix) ? baseTitle : `${baseTitle}${suffix}`;
            const comp = readSummary(source);
            const validAll = history.filter((m) => m && !m.isError);
            const boundaryIdx = comp.compressedUntilId
              ? validAll.findIndex((m) => m.id === comp.compressedUntilId)
              : -1;
            const targetValidIdx = validAll.findIndex((m) => m.id === messageId);
            const keepSummary = Boolean(
              comp.contextSummary && boundaryIdx >= 0 && targetValidIdx >= boundaryIdx
            );
            const { session } = await duplicateSessionBranch({
              sourceSessionId: activeSessionId,
              messages: history.slice(0, idx + 1),
              title: branchTitle,
              model: currentModel,
              systemPrompt: systemPromptRef.current,
              compressionState: keepSummary ? comp : null,
            });
            onSessionTouchedRef.current?.();
            return version === loadVersionRef.current ? session : null;
          } catch (error: unknown) {
            console.error('Error branching session:', error);
            toast.error(i18n.t('actionFailed', { msg: getErrorMessage(error, i18n.t('somethingWentWrong')) }));
            return null;
          }
        })) ?? null
      );
    },
    [isStreaming, currentModel, withActionLock]
  );

  const editAndResend = useCallback(
    async (messageId: string, newText: string) => {
      if (isStreaming || actionInFlightRef.current || streamingRef.current || !newText.trim()) return;
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId) return;

      const idx = messages.findIndex((msg) => msg.id === messageId);
      if (idx === -1 || !messages[idx].isUser) return;

      await withActionLock(async () => {
        const target = captureChatTarget(currentModel);
        const version = loadVersionRef.current;
        await replyWritesRef.current.get(activeSessionId);
        if (version !== loadVersionRef.current || sessionIdRef.current !== activeSessionId) return;
        const edited = messages[idx];
        const idsAfter = messages.slice(idx + 1).map((msg) => msg.id);
        try {
          await editMessageAndTruncateInDB(
            activeSessionId,
            { ...edited, text: newText, isUser: true },
            idsAfter
          );
        } catch (error: unknown) {
          console.error('Error editing message:', error);
          toast.error(i18n.t('editMessageFailed'));
          return;
        }
        if (version !== loadVersionRef.current || sessionIdRef.current !== activeSessionId) return;

        dispatchMessages({ type: 'TRUNCATE_AFTER', id: messageId });
        dispatchMessages({ type: 'SET_TEXT', id: messageId, payload: newText });

        const aiMessage: ChatMessage = {
          id: uuidv4(),
          text: '',
          isUser: false,
          model: currentModel,
          timestamp: new Date().toISOString(),
        };
        dispatchMessages({ type: 'ADD_MESSAGE', payload: aiMessage });

        const comp = compressionRef.current || EMPTY_COMPRESSION;
        const invalidateSummary = shouldInvalidateSummary(
          messages,
          messageId,
          comp.compressedUntilId
        );
        if (invalidateSummary) {
          applySummary(EMPTY_COMPRESSION);
        }

        const conversation: ConversationMessage[] = [
          ...toConversation(messages.slice(0, idx), {
            stripImages: !isLikelyVisionModel(currentModel),
          }),
          { role: 'user', content: buildUserContent(newText, edited.images, edited.attachments) },
        ];
        await runCompletion({
          conversation,
          aiMessageId: aiMessage.id,
          activeSessionId,
          existingTimestamp: aiMessage.timestamp || null,
          target,
          rawMessagesOverride: messages.slice(0, idx),
          ...(invalidateSummary ? { compressionOverride: EMPTY_COMPRESSION } : {}),
          titlePrompt: idx === 0 ? newText : null,
        });
      });
    },
    [messages, isStreaming, runCompletion, currentModel, applySummary, withActionLock]
  );

  const continueGeneration = useCallback(async () => {
    if (isStreaming || actionInFlightRef.current || streamingRef.current) return;
    const activeSessionId = sessionIdRef.current;
    if (!activeSessionId) return;

    const last = messages.at(-1);
    if (!last || last.isUser || !last.text) return;

    await withActionLock(async () => {
      const nextVersions = Array.isArray(last.versions) ? last.versions : null;
      const activeIdx = nextVersions ? getActiveVersionIndex(last) : null;
      await runCompletion({
        conversation: buildContinueConversation(messages, undefined, {
          stripImages: !isLikelyVisionModel(currentModel),
        }),
        aiMessageId: last.id,
        activeSessionId,
        existingText: last.text,
        existingReasoning: last.reasoning || '',
        existingThinkingMs: last.thinkingMs || 0,
        existingTimestamp: last.timestamp || null,
        baseVersions: nextVersions,
        activeVersionIndex: activeIdx,
        target: captureChatTarget(currentModel),
      });
    });
  }, [messages, isStreaming, runCompletion, currentModel, withActionLock]);

  const deleteMessage = useCallback(
    async (messageId: string) => {
      if (isStreaming || actionInFlightRef.current || streamingRef.current) return;
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId) return;
      const version = loadVersionRef.current;
      await withActionLock(async () => {
        try {
          const comp = compressionRef.current || EMPTY_COMPRESSION;
          const invalidateSummary = shouldInvalidateSummary(
            messagesRef.current,
            messageId,
            comp.compressedUntilId
          );
          await replyWritesRef.current.get(activeSessionId);
          if (version !== loadVersionRef.current || sessionIdRef.current !== activeSessionId) return;
          await deleteMessageFromDB(messageId, activeSessionId);
          if (version !== loadVersionRef.current || sessionIdRef.current !== activeSessionId) return;
          dispatchMessages({ type: 'REMOVE_MESSAGE', id: messageId });
          if (invalidateSummary) {
            applySummary(EMPTY_COMPRESSION);
          }
        } catch (error: unknown) {
          if (sessionIdRef.current !== activeSessionId) return;
          console.error('Error deleting message:', error);
          toast.error(i18n.t('actionFailed', { msg: getErrorMessage(error, i18n.t('somethingWentWrong')) }));
        }
      });
    },
    [isStreaming, applySummary, withActionLock]
  );

  const compressContext = useCallback(
    async ({
      useLocal = false,
      silent = false,
      target = captureChatTarget(currentModel),
      editedText,
    }: CompressContextOptions = {}) => {
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId || actionInFlightRef.current || streamingRef.current || isStreaming) {
        return { cancelled: true };
      }
      const controller = new AbortController();
      summaryRequestRef.current = controller;
      actionInFlightRef.current = true;
      setIsCompressing(true);
      try {
        await replyWritesRef.current.get(activeSessionId);
        if (controller.signal.aborted) return { cancelled: true };
        if (messagesRef.current.some((message) => unsavedIdsRef.current.has(message.id))) {
          if (!silent) toast.warning(i18n.t('compressUnsaved'));
          return {};
        }
        const result = await updateSessionSummary({
          sessionId: activeSessionId,
          current: compressionRef.current,
          loadedMessages: messagesRef.current,
          target,
          signal: controller.signal,
          contextTokens: getConfig().contextTokens,
          useLocal,
          editedText,
        });
        if (controller.signal.aborted) return { cancelled: true };
        if (!result) {
          if (!silent) toast.info(i18n.t('compressNothing'));
          return {};
        }
        applySummary(result.next);
        if (editedText === '') {
          toast.success(i18n.t('contextRestored'));
        } else if (editedText === undefined) {
          toast.success(
            i18n.t(silent ? 'autoCompressTriggered' : 'compressSuccess', {
              n: result.addedCount,
            })
          );
        }
        return result;
      } catch (error: unknown) {
        if (controller.signal.aborted) return { cancelled: true };
        if (getErrorStatus(error) === 409) {
          toast.warning(i18n.t('compressHistoryChanged'));
          retryLoadMessages();
          return { cancelled: true };
        }
        if (silent && !useLocal && editedText === undefined) {
          try {
            const fallback = await updateSessionSummary({
              sessionId: activeSessionId,
              current: compressionRef.current,
              loadedMessages: messagesRef.current,
              target,
              signal: controller.signal,
              contextTokens: getConfig().contextTokens,
              useLocal: true,
            });
            if (controller.signal.aborted) return { cancelled: true };
            if (fallback) {
              applySummary(fallback.next);
              toast.info(i18n.t('autoCompressLocalFallback', { n: fallback.addedCount }));
              return fallback;
            }
          } catch {
            // 兜底摘要也失败时保持原消息并继续，避免阻塞发送
          }
        }
        if (!silent) {
          toast.error(
            editedText !== undefined
              ? i18n.t('compressSaveFailed')
              : i18n.t('compressFailed', { msg: getErrorMessage(error, i18n.t('somethingWentWrong')) })
          );
        }
        return {};
      } finally {
        if (summaryRequestRef.current === controller) {
          summaryRequestRef.current = null;
          actionInFlightRef.current = false;
          setIsCompressing(false);
        }
      }
    },
    [currentModel, isStreaming, applySummary, retryLoadMessages]
  );

  const cancelChatCompletion = useCallback(() => {
    const pending = streamingRef.current;
    streamingRef.current = null;
    setIsStreaming(false);
    if (pending) {
      const hasContent = Boolean(pending.getContent());
      const hasReasoning = Boolean(pending.getReasoning?.());
      const hasImages = Boolean(pending.getImages?.().length);
      if (hasContent) {
        setCanContinue(true);
      } else if (!hasReasoning && !hasImages) {
        if (Array.isArray(pending.versions) && pending.versions.length > 1) {
          dispatchMessages({
            type: 'POP_VERSION',
            id: pending.messageId,
            restoreIndex: pending.previousVersionIndex,
          });
          pending.controller?.abort();
          return;
        }
        dispatchMessages({ type: 'REMOVE_MESSAGE', id: pending.messageId });
      }
    }
    abortAndPersistPending(pending);
  }, [abortAndPersistPending]);

  const activeComp = compressionState;
  const compressionSlice = useMemo(
    () =>
      buildCompressionSlice(messages, {
        compressedUntilId: activeComp.compressedUntilId,
      }),
    [messages, activeComp.compressedUntilId]
  );

  const contextStats = useMemo(() => {
    const conv = toConversation(messages, {
      stripImages: !isLikelyVisionModel(currentModel),
    });
    return composeContextWithSummary({
      systemPrompt,
      contextSummary: activeComp.contextSummary,
      compressedUntilId: activeComp.compressedUntilId,
      compressedCount: activeComp.compressedCount,
      rawMessages: messages,
      conversation: conv,
      maxTokens: llmConfig.contextTokens,
      lang,
    });
  }, [
    messages,
    currentModel,
    systemPrompt,
    activeComp.contextSummary,
    activeComp.compressedUntilId,
    activeComp.compressedCount,
    llmConfig.contextTokens,
    lang,
  ]);

  return {
    sessionTitle,
    setSessionTitle,
    systemPrompt,
    setSystemPrompt,
    compressionState,
    messages,
    input,
    setInput,
    setDraftForSession,
    isStreaming,
    isCompressing,
    canCompress: compressionSlice.hasCompressible,
    compressContext,
    handleChatCompletion,
    messagesEndRef,
    cancelChatCompletion,
    hasMore,
    isLoadingMore,
    loadMoreMessages,
    loadError,
    retryLoadMessages,
    initialLoaded: initialLoaded && !loadError,
    canContinue,
    regenerate,
    switchVersion,
    branchFromMessage,
    editAndResend,
    continueGeneration,
    deleteMessage,
    autoFollowRef,
    contextStats,
  };
};
