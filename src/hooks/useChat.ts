import { useState, useEffect, useLayoutEffect, useRef, useCallback, useReducer, useMemo } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  captureChatTarget,
  generateChatCompletion,
  generateTitle,
} from '../apis/chat';
import {
  saveMessageToDB,
  loadMessagesBySessionPaged,
  loadAllMessagesForSession,
  updateSessionTitle,
  touchSession,
  deleteMessageFromDB,
  editMessageAndTruncateInDB,
  duplicateSessionBranch,
  getSessionById,
} from '../store/db';
import { getConfig, useLlmConfig } from '../store/llmConfig';
import { estimateTokens } from '../utils/context';
import {
  buildCompressionSlice,
  composeContextWithSummary,
  shouldInvalidateSummary,
} from '../utils/contextCompression';
import { buildUserContent } from '../utils/attachments';
import { toast } from '../utils/toast';
import i18n from '../locales/i18n';
import { EMPTY_COMPRESSION, readSummary, updateSessionSummary } from './sessionSummary';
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

const persistMessage = async (msg: ChatMessage, sessionId: string): Promise<boolean> => {
  try {
    await saveMessageToDB(msg, sessionId);
    return true;
  } catch (error: unknown) {
    console.error('消息保存到本地失败：', error);
    const errName = error instanceof Error ? error.name : '';
    toast.warning(
      errName === 'QuotaExceededError'
        ? '浏览器存储空间不足，本条消息不会保存到历史（可删除旧会话释放空间）'
        : '消息保存到本地失败，刷新后可能丢失本条记录'
    );
    return false;
  }
};

const MAX_MESSAGE_VERSIONS = 20;

export const extractVersionSnapshot = (msg: ChatMessage | null | undefined): MessageVersionSnapshot => ({
  text: msg?.text || '',
  reasoning: msg?.reasoning || '',
  thinkingMs: msg?.thinkingMs ?? null,
  model: msg?.model || '',
  errorMessage: msg?.errorMessage || '',
  isError: Boolean(msg?.isError),
  interrupted: Boolean(msg?.interrupted),
  usage: msg?.usage || null,
});

export const getMessageVersions = (msg: ChatMessage): MessageVersionSnapshot[] =>
  Array.isArray(msg?.versions) && msg.versions.length > 0
    ? msg.versions
    : [extractVersionSnapshot(msg)];

export const getActiveVersionIndex = (msg: ChatMessage): number => {
  if (!Array.isArray(msg?.versions) || msg.versions.length === 0) return 0;
  const raw = typeof msg.activeVersionIndex === 'number' ? msg.activeVersionIndex : msg.versions.length - 1;
  return Math.max(0, Math.min(raw, msg.versions.length - 1));
};

const syncActiveVersion = (msg: ChatMessage): ChatMessage => {
  if (!Array.isArray(msg?.versions) || msg.versions.length === 0) return msg;
  const idx = getActiveVersionIndex(msg);
  const nextVersions = msg.versions.map((v, i) => (i === idx ? extractVersionSnapshot(msg) : v));
  return { ...msg, versions: nextVersions, activeVersionIndex: idx };
};

export const pushNewMessageVersion = (msg: ChatMessage, nextModel = ''): ChatMessage => {
  const existing = getMessageVersions(msg);
  const activeIdx = getActiveVersionIndex(msg);
  const synced = existing.map((v, i) => (i === activeIdx ? extractVersionSnapshot(msg) : v));
  const emptyVersion: MessageVersionSnapshot = {
    text: '',
    reasoning: '',
    thinkingMs: null,
    model: nextModel || msg.model || '',
    errorMessage: '',
    isError: false,
    interrupted: false,
    usage: null,
  };
  let nextVersions = [...synced, emptyVersion];
  if (nextVersions.length > MAX_MESSAGE_VERSIONS) {
    nextVersions = nextVersions.slice(nextVersions.length - MAX_MESSAGE_VERSIONS);
  }
  return {
    ...msg,
    ...emptyVersion,
    versions: nextVersions,
    activeVersionIndex: nextVersions.length - 1,
  };
};

export const selectMessageVersion = (msg: ChatMessage, nextIndex: number): ChatMessage => {
  const versions = getMessageVersions(msg);
  if (versions.length <= 1) return msg;
  const activeIdx = getActiveVersionIndex(msg);
  const synced = versions.map((v, i) => (i === activeIdx ? extractVersionSnapshot(msg) : v));
  const targetIdx = Math.max(0, Math.min(nextIndex, synced.length - 1));
  const target = synced[targetIdx];
  return {
    ...msg,
    text: target.text || '',
    reasoning: target.reasoning || '',
    thinkingMs: target.thinkingMs ?? null,
    model: target.model || '',
    errorMessage: target.errorMessage || '',
    isError: Boolean(target.isError),
    interrupted: Boolean(target.interrupted),
    usage: target.usage || null,
    versions: synced,
    activeVersionIndex: targetIdx,
  };
};

export const popVersionAndRestore = (
  msg: ChatMessage,
  restoreIndex: number | null = null
): ChatMessage => {
  const versions = getMessageVersions(msg);
  if (versions.length <= 1) return msg;
  const nextVersions = versions.slice(0, -1);
  const targetIdx =
    typeof restoreIndex === 'number'
      ? Math.max(0, Math.min(restoreIndex, nextVersions.length - 1))
      : nextVersions.length - 1;
  const target = nextVersions[targetIdx];
  return {
    ...msg,
    text: target.text || '',
    reasoning: target.reasoning || '',
    thinkingMs: target.thinkingMs ?? null,
    model: target.model || '',
    errorMessage: target.errorMessage || '',
    isError: Boolean(target.isError),
    interrupted: Boolean(target.interrupted),
    usage: target.usage || null,
    versions: nextVersions,
    activeVersionIndex: targetIdx,
  };
};

export type MessagesAction =
  | { type: 'SET_MESSAGES'; payload: ChatMessage[] }
  | { type: 'ADD_MESSAGE'; payload: ChatMessage }
  | { type: 'PREPEND_MESSAGES'; payload: ChatMessage[] }
  | { type: 'UPDATE_MESSAGE'; id: string; payload: string }
  | { type: 'UPDATE_REASONING'; id: string; payload: string }
  | { type: 'APPEND_ERROR'; id: string; payload: string }
  | { type: 'SET_TEXT'; id: string; payload: string; model?: string }
  | { type: 'PUSH_VERSION'; id: string; model?: string }
  | { type: 'SELECT_VERSION'; id: string; index: number }
  | { type: 'POP_VERSION'; id: string; restoreIndex?: number | null }
  | { type: 'SET_META'; id: string; payload: Partial<ChatMessage> }
  | { type: 'SET_USAGE'; id: string; payload: TokenUsage }
  | { type: 'REMOVE_MESSAGE'; id: string }
  | { type: 'TRUNCATE_AFTER'; id: string }
  | { type: 'CLEAR_HISTORY' };

export const messagesReducer = (state: ChatMessage[], action: MessagesAction): ChatMessage[] => {
  switch (action.type) {
    case 'SET_MESSAGES':
      return action.payload;
    case 'ADD_MESSAGE':
      return [...state, action.payload];
    case 'PREPEND_MESSAGES':
      return [...action.payload, ...state];
    case 'UPDATE_MESSAGE':
      return state.map((msg) =>
        msg.id === action.id ? syncActiveVersion({ ...msg, text: msg.text + action.payload }) : msg
      );
    case 'UPDATE_REASONING':
      return state.map((msg) =>
        msg.id === action.id
          ? syncActiveVersion({ ...msg, reasoning: `${msg.reasoning || ''}${action.payload}` })
          : msg
      );
    case 'APPEND_ERROR':
      return state.map((msg) =>
        msg.id === action.id
          ? syncActiveVersion({
              ...msg,
              errorMessage: msg.errorMessage
                ? `${msg.errorMessage}\n${action.payload}`
                : action.payload,
              isError: true,
            })
          : msg
      );
    case 'SET_TEXT':
      return state.map((msg) => {
        if (msg.id !== action.id) return msg;
        const next: ChatMessage = {
          ...msg,
          text: action.payload,
          isError: false,
          ...(msg.isUser
            ? {}
            : {
                errorMessage: '',
                reasoning: '',
                thinkingMs: null,
                usage: null,
                interrupted: false,
                ...(action.model !== undefined ? { model: action.model } : {}),
              }),
        };
        return msg.isUser ? next : syncActiveVersion(next);
      });
    case 'PUSH_VERSION':
      return state.map((msg) =>
        msg.id === action.id ? pushNewMessageVersion(msg, action.model) : msg
      );
    case 'SELECT_VERSION':
      return state.map((msg) =>
        msg.id === action.id ? selectMessageVersion(msg, action.index) : msg
      );
    case 'POP_VERSION':
      return state.map((msg) =>
        msg.id === action.id ? popVersionAndRestore(msg, action.restoreIndex ?? null) : msg
      );
    case 'SET_META':
      return state.map((msg) =>
        msg.id === action.id ? syncActiveVersion({ ...msg, ...action.payload }) : msg
      );
    case 'SET_USAGE':
      return state.map((msg) =>
        msg.id === action.id ? syncActiveVersion({ ...msg, usage: action.payload }) : msg
      );
    case 'REMOVE_MESSAGE':
      return state.filter((msg) => msg.id !== action.id);
    case 'TRUNCATE_AFTER': {
      const idx = state.findIndex((msg) => msg.id === action.id);
      return idx === -1 ? state : state.slice(0, idx + 1);
    }
    case 'CLEAR_HISTORY':
      return [];
    default:
      return state;
  }
};

export const toConversation = (msgs: ChatMessage[] | null | undefined): ConversationMessage[] =>
  (msgs || [])
    .filter((msg) => msg && !msg.isError)
    .map<ConversationMessage>((msg) =>
      msg.isUser
        ? { role: 'user', content: buildUserContent(msg.text, msg.images, msg.attachments) }
        : { role: 'assistant', content: msg.text }
    )
    .filter((msg) =>
      typeof msg.content === 'string'
        ? msg.content.trim().length > 0
        : Array.isArray(msg.content) && msg.content.length > 0
    );

export const buildContinueConversation = (
  msgs: ChatMessage[],
  continuePrompt: string = i18n.t('continuePrompt')
): ConversationMessage[] => {
  const conversation = toConversation(msgs);
  if (
    conversation.length > 0 &&
    conversation[conversation.length - 1].role === 'assistant' &&
    continuePrompt?.trim()
  ) {
    return [...conversation, { role: 'user', content: continuePrompt.trim() }];
  }
  return conversation;
};

export const withSystemPrompt = (
  conversation: ConversationMessage[],
  systemPrompt?: string
): ConversationMessage[] => {
  const trimmed = (systemPrompt || '').trim();
  if (!trimmed) return conversation;
  return [{ role: 'system', content: trimmed }, ...conversation];
};

export const isStaleSessionRequest = ({
  cancelled = false,
  currentVersion,
  requestVersion,
  currentSessionId,
  requestSessionId,
}: {
  cancelled?: boolean;
  currentVersion: number;
  requestVersion: number;
  currentSessionId: string | undefined;
  requestSessionId: string | undefined;
}): boolean =>
  cancelled || currentVersion !== requestVersion || currentSessionId !== requestSessionId;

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
  const [systemPrompt, setSystemPrompt] = useState('');
  const [compressionState, setCompressionState] = useState<CompressionState>(EMPTY_COMPRESSION);
  const [messages, dispatchMessages] = useReducer(messagesReducer, []);
  const llmConfig = useLlmConfig();
  const [input, setInput] = useState('');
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

  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const retryLoadMessages = useCallback(() => {
    setReloadSeq((n) => n + 1);
  }, []);
  const [initialLoaded, setInitialLoaded] = useState(!sessionId);
  const loadVersionRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const actionInFlightRef = useRef(false);

  const summaryRequestRef = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    sessionIdRef.current = sessionId;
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
      if (partialText || partialReasoning) {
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

  useEffect(() => {
    sessionIdRef.current = sessionId;
    const version = ++loadVersionRef.current;
    loadingMoreRef.current = false;
    let cancelled = false;
    const skipLoad = Boolean(sessionId && skipNextLoadRef.current === sessionId);
    skipNextLoadRef.current = null;
    if (!skipLoad) unsavedIdsRef.current.clear();

    if (!sessionId) {
      setSystemPrompt('');
      applySummary(EMPTY_COMPRESSION);
      dispatchMessages({ type: 'CLEAR_HISTORY' });
      setHasMore(false);
      setIsLoadingMore(false);
      setLoadError(null);
      setInitialLoaded(true);
      return () => {
        cancelled = true;
      };
    }
    if (skipLoad) {
      setHasMore(false);
      setIsLoadingMore(false);
      setLoadError(null);
      setInitialLoaded(true);
      return () => {
        cancelled = true;
      };
    }
    setSystemPrompt('');
    applySummary(EMPTY_COMPRESSION);
    setInitialLoaded(false);
    setLoadError(null);
    dispatchMessages({ type: 'CLEAR_HISTORY' });
    setHasMore(true);
    const targetSessionId = sessionId;
    const load = async () => {
      setIsLoadingMore(true);
      try {
        await replyWritesRef.current.get(targetSessionId);
        if (cancelled) return;
        const PAGE_SIZE = 30;
        const BOUNDARY_PAGE_SIZE = 200;
        const [sessionMeta, firstPage] = await Promise.all([
          getSessionById(targetSessionId),
          loadMessagesBySessionPaged(targetSessionId, PAGE_SIZE, 0),
        ]);
        if (!sessionMeta) throw new Error(i18n.t('loadHistoryFailed'));
        let history = firstPage;
        let gotFullPage = history.length === PAGE_SIZE;

        const boundaryId = sessionMeta?.contextSummary ? sessionMeta?.compressedUntilId || '' : '';
        while (boundaryId && gotFullPage && !history.some((m) => m && m.id === boundaryId)) {
          if (
            isStaleSessionRequest({
              cancelled,
              currentVersion: loadVersionRef.current,
              requestVersion: version,
              currentSessionId: sessionIdRef.current,
              requestSessionId: targetSessionId,
            })
          ) {
            return;
          }
          const older = await loadMessagesBySessionPaged(
            targetSessionId,
            BOUNDARY_PAGE_SIZE,
            history.length
          );
          if (!older.length) {
            gotFullPage = false;
            break;
          }
          history = [...older, ...history];
          gotFullPage = older.length === BOUNDARY_PAGE_SIZE;
        }

        if (
          isStaleSessionRequest({
            cancelled,
            currentVersion: loadVersionRef.current,
            requestVersion: version,
            currentSessionId: sessionIdRef.current,
            requestSessionId: targetSessionId,
          })
        ) {
          return;
        }
        applySummary(readSummary(sessionMeta));
        setSystemPrompt(sessionMeta.systemPrompt || '');
        dispatchMessages({ type: 'SET_MESSAGES', payload: history });
        setHasMore(gotFullPage);
        const last = history[history.length - 1];
        if (last && !last.isUser && last.interrupted && last.text) {
          setCanContinue(true);
        }
      } catch (error: unknown) {
        if (
          !isStaleSessionRequest({
            cancelled,
            currentVersion: loadVersionRef.current,
            requestVersion: version,
            currentSessionId: sessionIdRef.current,
            requestSessionId: targetSessionId,
          })
        ) {
          console.error('Error loading initial messages:', error);
          setLoadError(error);
        }
      } finally {
        if (
          !isStaleSessionRequest({
            cancelled,
            currentVersion: loadVersionRef.current,
            requestVersion: version,
            currentSessionId: sessionIdRef.current,
            requestSessionId: targetSessionId,
          })
        ) {
          setIsLoadingMore(false);
          setInitialLoaded(true);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [sessionId, reloadSeq, applySummary]);

  const loadMoreMessages = useCallback(async (): Promise<number> => {
    if (!sessionId || loadingMoreRef.current || isLoadingMore || !hasMore) return 0;
    const targetSessionId = sessionId;
    const version = loadVersionRef.current;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    try {
      const PAGE_SIZE = 30;
      const olderMessages = await loadMessagesBySessionPaged(
        targetSessionId,
        PAGE_SIZE,
        messages.length
      );
      if (
        isStaleSessionRequest({
          currentVersion: loadVersionRef.current,
          requestVersion: version,
          currentSessionId: sessionIdRef.current,
          requestSessionId: targetSessionId,
        })
      ) {
        return 0;
      }
      setHasMore(olderMessages.length === PAGE_SIZE);
      if (olderMessages.length > 0) {
        dispatchMessages({ type: 'PREPEND_MESSAGES', payload: olderMessages });
      }
      return olderMessages.length;
    } catch (error: unknown) {
      console.error('Error loading older messages:', error);
      toast.error(i18n.t('loadMoreFailed'));
      return 0;
    } finally {
      if (
        loadVersionRef.current === version &&
        sessionIdRef.current === targetSessionId
      ) {
        loadingMoreRef.current = false;
        setIsLoadingMore(false);
      }
    }
  }, [sessionId, isLoadingMore, hasMore, messages.length]);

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
      let aiErrorMessage = '';
      let hadError = false;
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
            if (!isCurrent()) return;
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

              if (!hadError && !aiMessageContent.trim() && !aiReasoningContent.trim()) {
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

            resetStallTimer();

            if (meta?.isReasoning) {
              if (thinkingStartedAt === null && thinkingMs === 0) {
                thinkingStartedAt = Date.now();
              }
              aiReasoningContent += chunk;
              pendingReasoningChunk += chunk;
              scheduleFlush();
              return;
            }

            finalizeThinkingDuration();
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

  const handleChatCompletion = useCallback(
    async (
      inputText: string,
      conversation: ConversationMessage[],
      directSessionId?: string,
      extras: HandleChatCompletionExtras = {}
    ) => {
      if (actionInFlightRef.current || streamingRef.current) return;
      actionInFlightRef.current = true;
      try {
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
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [runCompletion, currentModel, persistVisibleMessage]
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

      actionInFlightRef.current = true;
      try {
        const last = messages[messages.length - 1];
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
          const hasExistingBody = Boolean((last.text || '').trim() || (last.reasoning || '').trim());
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
          conversation: toConversation(contextMessages),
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
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [messages, isStreaming, runCompletion, currentModel]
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
      actionInFlightRef.current = true;
      try {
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
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [messages, isStreaming, applySummary]
  );

  const branchFromMessage = useCallback(
    async (messageId: string): Promise<ChatSession | null> => {
      if (isStreaming || actionInFlightRef.current || streamingRef.current) return null;
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId) return null;
      const version = loadVersionRef.current;
      actionInFlightRef.current = true;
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
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [isStreaming, currentModel]
  );

  const editAndResend = useCallback(
    async (messageId: string, newText: string) => {
      if (isStreaming || actionInFlightRef.current || streamingRef.current || !newText.trim()) return;
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId) return;

      const idx = messages.findIndex((msg) => msg.id === messageId);
      if (idx === -1 || !messages[idx].isUser) return;

      actionInFlightRef.current = true;
      try {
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
          ...toConversation(messages.slice(0, idx)),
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
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [messages, isStreaming, runCompletion, currentModel, applySummary]
  );

  const continueGeneration = useCallback(async () => {
    if (isStreaming || actionInFlightRef.current || streamingRef.current) return;
    const activeSessionId = sessionIdRef.current;
    if (!activeSessionId) return;

    const last = messages[messages.length - 1];
    if (!last || last.isUser || !last.text) return;

    actionInFlightRef.current = true;
    try {
      const nextVersions = Array.isArray(last.versions) ? last.versions : null;
      const activeIdx = nextVersions ? getActiveVersionIndex(last) : null;
      await runCompletion({
        conversation: buildContinueConversation(messages),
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
    } finally {
      actionInFlightRef.current = false;
    }
  }, [messages, isStreaming, runCompletion, currentModel]);

  const deleteMessage = useCallback(
    async (messageId: string) => {
      if (isStreaming || actionInFlightRef.current || streamingRef.current) return;
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId) return;
      const version = loadVersionRef.current;
      actionInFlightRef.current = true;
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
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [isStreaming, applySummary]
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
      if (hasContent) {
        setCanContinue(true);
      } else if (!hasReasoning) {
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
    const conv = toConversation(messages);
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
    systemPrompt,
    activeComp.contextSummary,
    activeComp.compressedUntilId,
    activeComp.compressedCount,
    llmConfig.contextTokens,
    lang,
  ]);

  return {
    systemPrompt,
    setSystemPrompt,
    compressionState,
    messages,
    input,
    setInput,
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
