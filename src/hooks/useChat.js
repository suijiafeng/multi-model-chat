import { useState, useEffect, useLayoutEffect, useRef, useCallback, useReducer, useMemo } from 'react';
import { message as antdMessage } from 'antd';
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
import i18n from '../locales/i18n';
import { EMPTY_COMPRESSION, readSummary, updateSessionSummary } from './sessionSummary';

// 消息落库的兜底封装：写入失败（最常见是 base64 图片撑爆存储配额）时
// 提示用户但不抛出——本地持久化失败不应该中断正在进行的对话流
const persistMessage = async (msg, sessionId) => {
  try {
    await saveMessageToDB(msg, sessionId);
    return true;
  } catch (error) {
    console.error('消息保存到本地失败：', error);
    antdMessage.warning(
      error?.name === 'QuotaExceededError'
        ? '浏览器存储空间不足，本条消息不会保存到历史（可删除旧会话释放空间）'
        : '消息保存到本地失败，刷新后可能丢失本条记录'
    );
    return false;
  }
};

const MAX_MESSAGE_VERSIONS = 20;

export const extractVersionSnapshot = (msg) => ({
  text: msg?.text || '',
  reasoning: msg?.reasoning || '',
  thinkingMs: msg?.thinkingMs ?? null,
  model: msg?.model || '',
  errorMessage: msg?.errorMessage || '',
  isError: Boolean(msg?.isError),
  interrupted: Boolean(msg?.interrupted),
  usage: msg?.usage || null,
});

export const getMessageVersions = (msg) =>
  Array.isArray(msg?.versions) && msg.versions.length > 0
    ? msg.versions
    : [extractVersionSnapshot(msg)];

export const getActiveVersionIndex = (msg) => {
  if (!Array.isArray(msg?.versions) || msg.versions.length === 0) return 0;
  const raw = typeof msg.activeVersionIndex === 'number' ? msg.activeVersionIndex : msg.versions.length - 1;
  return Math.max(0, Math.min(raw, msg.versions.length - 1));
};

const syncActiveVersion = (msg) => {
  if (!Array.isArray(msg?.versions) || msg.versions.length === 0) return msg;
  const idx = getActiveVersionIndex(msg);
  const nextVersions = msg.versions.map((v, i) => (i === idx ? extractVersionSnapshot(msg) : v));
  return { ...msg, versions: nextVersions, activeVersionIndex: idx };
};

export const pushNewMessageVersion = (msg, nextModel = '') => {
  const existing = getMessageVersions(msg);
  const activeIdx = getActiveVersionIndex(msg);
  const synced = existing.map((v, i) => (i === activeIdx ? extractVersionSnapshot(msg) : v));
  const emptyVersion = {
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

export const selectMessageVersion = (msg, nextIndex) => {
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

export const popVersionAndRestore = (msg, restoreIndex = null) => {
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

export const messagesReducer = (state, action) => {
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
      // 错误文本单独记录在 errorMessage，保留已流出的部分正文不被覆盖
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
      // 直接替换整条消息文本（编辑消息 / 重新生成前清空旧回复），
      // 顺带清掉上一次可能残留的错误标记、思考过程、耗时、用量与中断标记
      return state.map((msg) => {
        if (msg.id !== action.id) return msg;
        const next = {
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
        msg.id === action.id ? popVersionAndRestore(msg, action.restoreIndex) : msg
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
      // 保留到指定消息为止（含），丢弃之后的所有消息——编辑分叉重发时使用
      const idx = state.findIndex((msg) => msg.id === action.id);
      return idx === -1 ? state : state.slice(0, idx + 1);
    }
    case 'CLEAR_HISTORY':
      return [];
    default:
      return state;
  }
};

// 内存中的消息数组 → 发给模型的 role/content 会话格式。
// 过滤掉错误消息与空消息，避免错误提示污染后续对话上下文；
// 用户消息若带图片/文件附件，组装成 OpenAI vision 兼容的 content（数组或注入文件文本）
export const toConversation = (msgs) =>
  (msgs || [])
    .filter((msg) => msg && !msg.isError)
    .map((msg) =>
      msg.isUser
        ? { role: 'user', content: buildUserContent(msg.text, msg.images, msg.attachments) }
        : { role: 'assistant', content: msg.text }
    )
    .filter((msg) =>
      typeof msg.content === 'string'
        ? msg.content.trim().length > 0
        : Array.isArray(msg.content) && msg.content.length > 0
    );

// "继续生成"上下文组装：对不支持 assistant prefill 的 OpenAI/Gemini 等接口，
// 在末尾 assistant 消息后补一条明确续写指令，避免模型无响应或重复输出
export const buildContinueConversation = (msgs, continuePrompt = i18n.t('continuePrompt')) => {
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

// 每会话系统提示词注入：非空时前置一条 system 消息。
// trimConversation 会始终保留开头的 system 消息，这里只负责拼装。
export const withSystemPrompt = (conversation, systemPrompt) => {
  const trimmed = (systemPrompt || '').trim();
  if (!trimmed) return conversation;
  return [{ role: 'system', content: trimmed }, ...conversation];
};

// 判断异步会话加载/分页请求返回时是否已过期（已卸载、版本推进或已切走会话）
export const isStaleSessionRequest = ({
  cancelled = false,
  currentVersion,
  requestVersion,
  currentSessionId,
  requestSessionId,
}) => cancelled || currentVersion !== requestVersion || currentSessionId !== requestSessionId;

export const useChat = (currentModel, sessionId, onSessionTouched) => {
  const [systemPrompt, setSystemPrompt] = useState('');
  const [compressionState, setCompressionState] = useState(EMPTY_COMPRESSION);
  const [messages, dispatchMessages] = useReducer(messagesReducer, []);
  const llmConfig = useLlmConfig();
  const [input, setInput] = useState('');
  const [lang, setLang] = useState(() => i18n.language || 'zh');
  useEffect(() => {
    if (typeof i18n.on !== 'function') return undefined;
    const onLanguageChanged = (lng) => setLang(lng || 'zh');
    i18n.on('languageChanged', onLanguageChanged);
    return () => {
      i18n.off?.('languageChanged', onLanguageChanged);
    };
  }, []);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  // 上一次生成被用户手动停止且已有部分内容时为 true，此时展示"继续生成"入口
  const [canContinue, setCanContinue] = useState(false);
  const messagesEndRef = useRef(null);
  const sessionIdRef = useRef(sessionId);
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const compressionRef = useRef(EMPTY_COMPRESSION);
  const applySummary = useCallback((next) => {
    compressionRef.current = next;
    setCompressionState(next);
  }, []);
  // 新建会话首次发消息时，直接在内存里持有消息，跳过 DB 重读
  const skipNextLoadRef = useRef(null);
  // 记录当前这个 hook 实例正在追踪的流式请求：{ messageId, sessionId, controller, getContent }
  // 这是"有没有请求在飞、属于哪个会话"的唯一数据来源
  const streamingRef = useRef(null);
  // 用 ref 镜像最新的 onSessionTouched，避免它成为下面 useCallback 的依赖
  const onSessionTouchedRef = useRef(onSessionTouched);
  useEffect(() => {
    onSessionTouchedRef.current = onSessionTouched;
  }, [onSessionTouched]);
  // 同上：system prompt 用 ref 镜像，避免它成为 runCompletion 的依赖
  const systemPromptRef = useRef(systemPrompt);
  useEffect(() => {
    systemPromptRef.current = systemPrompt;
  }, [systemPrompt]);

  // 分页及滚动控制相关状态
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const retryLoadMessages = useCallback(() => {
    setLoadError(null);
    setReloadSeq((n) => n + 1);
  }, []);
  // 当前会话是否已完成首次消息加载。
  // 刷新 /c/:id 页面时，在首屏加载完成前不能断言"这是个空会话"，
  // 否则欢迎语和居中输入框会先闪现一下再跳回消息布局（页面抖动）。
  // /new（无 sessionId）没有历史可加载，首帧即视为加载完成——
  // 否则会反过来：输入框先渲染在底部，effect 跑完才跳到居中（同样是抖动）
  const [initialLoaded, setInitialLoaded] = useState(!sessionId);
  // 单调递增的会话加载代际号，与 sessionIdRef 联合拦截切走后晚到的异步加载/分页响应
  const loadVersionRef = useRef(0);
  // 同步互斥锁：避免并发分页或双击提交在 React 状态更新前重复发起异步写入
  const loadingMoreRef = useRef(false);
  const actionInFlightRef = useRef(false);

  // 取消已经离开的会话的摘要请求，A → B → A 时也不能复用旧结果。
  const summaryRequestRef = useRef(null);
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

  // 写入失败的消息仍留在屏幕上。此时不能用存储快照压缩或自动重载覆盖它。
  const unsavedIdsRef = useRef(new Set());
  const persistVisibleMessage = useCallback(async (message, id) => {
    const saved = await persistMessage(message, id);
    if (sessionIdRef.current === id) {
      if (saved) unsavedIdsRef.current.delete(message.id);
      else unsavedIdsRef.current.add(message.id);
    }
    return saved;
  }, []);

  // SSE 回调不会等待异步落库。按会话串行保存回复，读快照和修改消息前等写入完成。
  const replyWritesRef = useRef(new Map());
  const saveReply = useCallback((reply, id) => {
    const writes = replyWritesRef.current;
    const previous = writes.get(id) || Promise.resolve();
    const write = previous.then(() => persistVisibleMessage(reply, id));
    writes.set(id, write);
    if (sessionIdRef.current === id && compressionRef.current.compressedUntilId === reply.id) {
      applySummary(EMPTY_COMPRESSION);
    }
    return write.finally(() => {
      if (writes.get(id) === write) writes.delete(id);
    });
  }, [applySummary, persistVisibleMessage]);

  // 中止一个流式请求，并把它已经生成的部分内容（含思考过程）保存下来。
  // 不管是用户主动点"停止"、切换到了别的会话，还是组件被卸载，统一走这一个函数，
  // 保证"离开一个还在生成中的会话"时的行为是一致、可预期的，不会丢内容。
  const abortAndPersistPending = useCallback((pending) => {
    if (!pending) return;
    pending.flush?.();
    pending.controller?.abort();
    const partialText = pending.getContent();
    const partialReasoning = pending.getReasoning?.() || '';
    const partialThinkingMs = pending.getThinkingMs?.() || 0;
    if (partialText || partialReasoning) {
      // interrupted 标记：这条 AI 回复是被中断的半成品。
      // 切回该会话/刷新页面加载历史时，据此恢复"继续生成"入口
      const baseVersions = Array.isArray(pending.versions) ? pending.versions : null;
      const versionIdx =
        baseVersions && typeof pending.activeVersionIndex === 'number'
          ? Math.max(0, Math.min(pending.activeVersionIndex, baseVersions.length - 1))
          : baseVersions
          ? baseVersions.length - 1
          : 0;
      const partialSnapshot = {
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
        .catch((error) => console.error('Error saving partial message:', error));
    }
  }, [saveReply]);

  // 是否跟随滚动到底部：用户在生成中主动向上滚动阅读时置 false，
  // 回到底部附近后恢复 true（由 ChatInterface 的滚动监听维护）
  const autoFollowRef = useRef(true);

  // 切换会话（包括跳转到 /new）时，如果上一个会话还有没结束的流式请求，
  // 主动中止并保存它已生成的部分内容——避免它在后台裸跑，
  // 和切换后的新会话共用同一份 isStreaming/streamingRef 状态而互相干扰。
  useEffect(() => {
    const pending = streamingRef.current;
    if (pending && pending.sessionId !== sessionId) {
      streamingRef.current = null;
      setIsStreaming(false);
      abortAndPersistPending(pending);
    }
    // "继续生成"入口只对当前会话的中断有效，切换会话后不再展示
    setCanContinue(false);
  }, [sessionId, abortAndPersistPending]);

  // 当 sessionId 变化时，加载对应会话的消息
  useEffect(() => {
    sessionIdRef.current = sessionId;
    const version = ++loadVersionRef.current;
    loadingMoreRef.current = false;
    let cancelled = false;
    const skipLoad = sessionId && skipNextLoadRef.current === sessionId;
    skipNextLoadRef.current = null;
    if (!skipLoad) unsavedIdsRef.current.clear();

    if (!sessionId) {
      setSystemPrompt('');
      applySummary(EMPTY_COMPRESSION);
      dispatchMessages({ type: 'CLEAR_HISTORY' });
      setHasMore(false);
      setIsLoadingMore(false);
      setLoadError(null);
      setInitialLoaded(true); // /new 没有历史可加载，可以立即展示空状态
      return () => {
        cancelled = true;
      };
    }
    // 新建会话首次发送时已在内存中持有消息，跳过 DB 重读避免竞态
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
    // 先清空上一个会话残留的消息，避免切换/刷新时短暂显示错误内容；
    // hasMore 也重置为 true，避免沿用上一个会话的旧值导致"加载中"提示该出现时没出现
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

        // 边界在首屏之前时，按服务端允许的最大页长向上定位，不在第 600 条截断。
        const boundaryId = sessionMeta?.contextSummary ? sessionMeta?.compressedUntilId || '' : '';
        while (
          boundaryId &&
          gotFullPage &&
          !history.some((m) => m && m.id === boundaryId)
        ) {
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
        // 最后一条是被中断的 AI 半成品回复 → 恢复"继续生成"入口
        const last = history[history.length - 1];
        if (last && !last.isUser && last.interrupted && last.text) {
          setCanContinue(true);
        }
      } catch (error) {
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
    load();
    return () => {
      cancelled = true;
    };
  }, [sessionId, reloadSeq, applySummary]);

  // 加载更多历史消息
  // 返回值：本次实际加载到的历史消息条数（0 表示没有更多/未加载到新内容）
  const loadMoreMessages = useCallback(async () => {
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
    } catch (error) {
      console.error('Error loading older messages:', error);
      antdMessage.error(i18n.t('loadMoreFailed'));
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

  // 组件真正卸载时（区别于上面的"切换会话"），兜底中止并保存还没结束的流式请求。
  // 依赖数组特意留空：只在挂载/卸载时绑定一次，cleanup 通过 ref 读取最新状态即可，
  // 不需要像之前那样依赖 controller、导致每次请求开始/结束都触发一次这个 cleanup。
  useEffect(() => {
    return () => {
      const pending = streamingRef.current;
      streamingRef.current = null;
      abortAndPersistPending(pending);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ──────────────────────────────────────────────
  // 流式请求核心：发送、重新生成、编辑重发、继续生成都复用这一个函数。
  // - conversation：发给模型的完整会话（发送前会做上下文截断）
  // - aiMessageId：本次流式输出写入的 AI 消息（须已存在于 messages state 中）
  // - existingText："继续生成"时传入已有的部分内容，新 chunk 在其后追加
  // - titlePrompt：非空时表示这是会话的首轮对话，结束后自动生成标题
  // ──────────────────────────────────────────────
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
    }) => {
      // 兜底：理论上不应该出现"上一个请求还没清理掉就开始新请求"，万一发生先结束它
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
      let capturedUsage = null;
      let thinkingStartedAt = null;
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
      // 分支或删除尾部消息后，正在重写的回复可能正好是原摘要的最后一条。
      const activeCompression = savedCompression.compressedUntilId === aiMessageId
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
      // 判断"这次回调是否还对应着 hook 当前在追踪的请求"——
      // 避免一个已经被切走/取消的旧请求在竞态情况下反过来覆盖新请求的状态
      const isCurrent = () => streamingRef.current?.controller === abortController;

      // 节流批量写入 state：模型/演示 provider 是逐字符或逐 token 回调的，
      // 如果每个字符都单独 dispatch 一次，Markdown 渲染层（react-markdown）会在
      // 每次更新时把已累积的全部文本重新解析一遍——文本越长，越到后面单次解析越贵，
      // 总耗时随内容长度呈平方增长，长回复会让页面卡死。
      // 这里把高频的字符级更新合并成固定节奏（约 20 次/秒）的批量更新，
      // dispatch 次数不再随内容长度增长，只随生成耗时增长，从根上避免平方级开销。
      let pendingChunk = '';
      let pendingReasoningChunk = '';
      let flushTimer = null;
      const flushPending = () => {
        if (flushTimer) clearTimeout(flushTimer);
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
        if (flushTimer) return;
        flushTimer = setTimeout(flushPending, 50);
      };

      // 空闲看门狗：请求发出后若连续一段时间收不到任何新内容（包括还没收到第一个字节），
      // 视为"接口卡住了"，自动中止并展示为错误——而不是让用户对着光标干等，
      // 又不知道是该继续等还是该手动点停止。
      // 用带 reason 的 abort 触发，这样能在下面 catch 里和"用户手动点停止"区分开
      // （手动取消走的是无 reason 的 abort，产生标准 AbortError）。
      const FIRST_CHUNK_TIMEOUT_MS = think ? 90000 : 60000;
      const STREAM_STALL_TIMEOUT_MS = 45000;
      const triggerStallAbort = () =>
        abortController.abort(new DOMException('模型长时间无响应', 'TimeoutError'));
      let stallTimer = setTimeout(triggerStallAbort, FIRST_CHUNK_TIMEOUT_MS);
      const resetStallTimer = () => {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(triggerStallAbort, STREAM_STALL_TIMEOUT_MS);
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
              // 请求正常结束，看门狗不用再守了（不重启，直接清掉）
              clearTimeout(stallTimer);

              // 结束前把节流缓冲区里还没落地的最后一小段内容 flush 掉，避免丢字
              flushPending();

              setIsStreaming(false);
              streamingRef.current = null;

              const durationMs = Date.now() - startedAt;
              const estOut = estimateTokens(aiMessageContent);
              const finalUsage = hadError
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

              // 空响应兜底：请求正常结束但既无正文又无思考过程，提示用户而不是留空白气泡
              if (!hadError && !aiMessageContent.trim() && !aiReasoningContent.trim()) {
                hadError = true;
                aiErrorMessage = i18n.t('errorEmptyResponse');
                dispatchMessages({ type: 'APPEND_ERROR', id: aiMessageId, payload: aiErrorMessage });
              }

              // 流式生成中途出错且已有部分正文：允许用户点「继续生成」接续写完
              const hasPartialAfterError = hadError && Boolean(aiMessageContent.trim());
              if (hasPartialAfterError) {
                setCanContinue(true);
              }

              const finalSnapshot = {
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

              // interrupted: 中途报错保留的半成品标记为 true，正常完成时显式清为 false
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

              // 首条对话结束后，自动生成标题
              if (titlePrompt) {
                try {
                  const titleResponse = await generateTitle({
                    ...target,
                    prompt: titlePrompt,
                    chat_id: activeSessionId,
                  });
                  const nextTitle =
                    titleResponse?.data?.title ||
                    titleResponse?.data?.data?.title ||
                    titlePrompt.trim().slice(0, 20);

                  if (nextTitle) {
                    await updateSessionTitle(activeSessionId, nextTitle);
                  }
                } catch (error) {
                  console.error('Error generating title:', error);
                }
              }
              // 通知外部（侧边栏）该会话有更新：刷新排序 / 拾取新标题
              // 即使用户已经切走了，这条已经完整生成的回复也应该正确入库、侧边栏也该更新
              onSessionTouchedRef.current?.();
              return;
            }

            if (meta?.isError) {
              // 请求已经以错误告终，看门狗不用再守了
              clearTimeout(stallTimer);

              // 错误前先把已缓冲的正常内容 flush 掉，保证两者不会被合并进同一次 dispatch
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

            // 收到了正常内容，说明接口没有卡住，重新起算看门狗倒计时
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
      } catch (error) {
        if (error.name !== 'AbortError') {
          console.error('Error generating chat completion:', error);
        }
      } finally {
        clearTimeout(stallTimer);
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
    async (input, conversation, directSessionId, extras = {}) => {
      if (actionInFlightRef.current || streamingRef.current) return;
      actionInFlightRef.current = true;
      try {
        // directSessionId：新建会话时由外部直接传入，避免等待 React state 更新
        if (directSessionId) {
          skipNextLoadRef.current = directSessionId;
          sessionIdRef.current = directSessionId; // 立即更新 ref，无需等 useEffect
          loadVersionRef.current += 1; // 使之前任何在途旧会话加载失效
        }
        const activeSessionId = directSessionId || sessionIdRef.current;
        if (!activeSessionId) return;

        // extras.images / extras.attachments：随消息持久化，展示与后续重发都用得到
        const target = extras.target || captureChatTarget(currentModel);
        const nowMs = Date.now();
        const userMessage = {
          id: uuidv4(),
          text: input,
          isUser: true,
          timestamp: new Date(nowMs).toISOString(),
          ...(extras.images?.length ? { images: extras.images } : {}),
          ...(extras.attachments?.length ? { attachments: extras.attachments } : {}),
        };
        const aiMessage = {
          id: uuidv4(),
          text: '',
          isUser: false,
          model: target.model,
          timestamp: new Date(nowMs + 1).toISOString(),
        };

        dispatchMessages({ type: 'ADD_MESSAGE', payload: userMessage });
        dispatchMessages({ type: 'ADD_MESSAGE', payload: aiMessage });
        // 等待建会话或自动摘要期间用户仍可继续编辑草稿。
        setInput((draft) => (draft === input ? '' : draft));
        extras.onAccepted?.();
        await persistVisibleMessage(userMessage, activeSessionId);

        if (sessionIdRef.current !== activeSessionId) return;

        await runCompletion({
          conversation,
          aiMessageId: aiMessage.id,
          activeSessionId,
          existingTimestamp: aiMessage.timestamp,
          target,
          rawMessagesOverride: extras.rawMessagesOverride ?? null,
          compressionOverride: extras.compressionOverride ?? null,
          // 首轮对话（会话里只有这一条用户消息）结束后自动生成标题
          titlePrompt: conversation.length === 1 ? input : null,
        });
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [runCompletion, currentModel, persistVisibleMessage]
  );

  // 重新生成最后一条 AI 回复（支持指定模型/服务商重试，保留历史版本供 < 1/N > 切换）
  const regenerate = useCallback(
    async (options) => {
      if (isStreaming || actionInFlightRef.current || streamingRef.current) return;
      const activeSessionId = sessionIdRef.current;
      if (!activeSessionId || messages.length === 0) return;

      const target = options?.target || captureChatTarget(options?.model || currentModel, options?.profileId);
      const compressionOverride =
        options && typeof options === 'object' && options.compressionOverride
          ? options.compressionOverride
          : null;
      const targetModel = target.model;

      actionInFlightRef.current = true;
      try {
        const last = messages[messages.length - 1];
        let aiMessageId;
        let contextMessages;
        let existingTimestamp = null;
        let baseVersions = null;
        let activeVersionIndex = null;
        let previousVersionIndex = null;

        if (!last.isUser) {
          aiMessageId = last.id;
          contextMessages = messages.slice(0, -1);
          existingTimestamp = last.timestamp || new Date().toISOString();
          const hasExistingBody = Boolean((last.text || '').trim() || (last.reasoning || '').trim());
          if (hasExistingBody) {
            previousVersionIndex = getActiveVersionIndex(last);
            const nextMsg = pushNewMessageVersion(last, targetModel);
            baseVersions = nextMsg.versions;
            activeVersionIndex = nextMsg.activeVersionIndex;
            dispatchMessages({ type: 'PUSH_VERSION', id: last.id, model: targetModel });
          } else {
            dispatchMessages({ type: 'SET_TEXT', id: last.id, payload: '', model: targetModel });
          }
        } else {
          // 边界情况：最后一条是用户消息（比如上次生成失败），直接补一条 AI 消息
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

  // 切换 AI 回复的版本（< 1 / N >），同步落盘以便刷新后保持当前选择
  const switchVersion = useCallback(
    async (messageId, nextIndex) => {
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

  // 从任意消息处创建分支新对话（复制 0..idx 到新会话）
  const branchFromMessage = useCallback(
    async (messageId) => {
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
      } catch (error) {
        console.error('Error branching session:', error);
        antdMessage.error(i18n.t('actionFailed', { msg: error.message || i18n.t('somethingWentWrong') }));
        return null;
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [isStreaming, currentModel]
  );

  // 编辑一条已发送的用户消息并分叉重发：
  // 事务性更新该消息并清除其后的所有历史记录，全部持久化成功后再变更内存状态与重新请求
  const editAndResend = useCallback(
    async (messageId, newText) => {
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
        } catch (error) {
          console.error('Error editing message:', error);
          antdMessage.error(i18n.t('editMessageFailed'));
          return;
        }
        if (version !== loadVersionRef.current || sessionIdRef.current !== activeSessionId) return;

        dispatchMessages({ type: 'TRUNCATE_AFTER', id: messageId });
        dispatchMessages({ type: 'SET_TEXT', id: messageId, payload: newText });

        const aiMessage = {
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

        const conversation = [
          ...toConversation(messages.slice(0, idx)),
          { role: 'user', content: buildUserContent(newText, edited.images, edited.attachments) },
        ];
        await runCompletion({
          conversation,
          aiMessageId: aiMessage.id,
          activeSessionId,
          existingTimestamp: aiMessage.timestamp,
          target,
          rawMessagesOverride: messages.slice(0, idx),
          ...(invalidateSummary ? { compressionOverride: EMPTY_COMPRESSION } : {}),
          // 编辑的是会话第一条消息时，重新生成标题
          titlePrompt: idx === 0 ? newText : null,
        });
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [messages, isStreaming, runCompletion, currentModel, applySummary]
  );

  // 继续生成：上次被手动停止后，让模型从中断处接着写。
  // 会话以"部分完成的 assistant 消息"结尾发送，新内容追加到同一条消息上。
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

  // 删除单条消息（内存 + DB）。生成中不允许删除，避免与流式写入竞态
  const deleteMessage = useCallback(
    async (messageId) => {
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
      } catch (error) {
        if (sessionIdRef.current !== activeSessionId) return;
        console.error('Error deleting message:', error);
        antdMessage.error(i18n.t('actionFailed', { msg: error.message || i18n.t('somethingWentWrong') }));
      } finally {
        actionInFlightRef.current = false;
      }
    },
    [isStreaming, applySummary]
  );

  // 手动编辑、移除和自动生成共用一个写入口。只有普通生成失败才允许降级裁剪。
  const compressContext = useCallback(
    async ({ useLocal = false, silent = false, target = captureChatTarget(currentModel), editedText } = {}) => {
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
          if (!silent) antdMessage.warning(i18n.t('compressUnsaved'));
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
          if (!silent) antdMessage.info(i18n.t('compressNothing'));
          return {};
        }
        applySummary(result.next);
        if (editedText === '') {
          antdMessage.success(i18n.t('contextRestored'));
        } else if (editedText === undefined) {
          antdMessage.success(i18n.t(silent ? 'autoCompressTriggered' : 'compressSuccess', {
            n: result.addedCount,
          }));
        }
        return result;
      } catch (error) {
        if (controller.signal.aborted) return { cancelled: true };
        if (error.status === 409 || error.response?.status === 409) {
          antdMessage.warning(i18n.t('compressHistoryChanged'));
          retryLoadMessages();
          return { cancelled: true };
        }
        if (!silent) {
          antdMessage.error(editedText !== undefined ? i18n.t('compressSaveFailed') :
            i18n.t('compressFailed', { msg: error?.message || i18n.t('somethingWentWrong') }));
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
        // 有部分内容：保存下来，并允许"继续生成"
        setCanContinue(true);
      } else if (!hasReasoning) {
        if (Array.isArray(pending.versions) && pending.versions.length > 1) {
          // 取消重新生成的空版本时，恢复上一版本而不丢弃历史回复
          dispatchMessages({
            type: 'POP_VERSION',
            id: pending.messageId,
            restoreIndex: pending.previousVersionIndex,
          });
          pending.controller?.abort();
          return;
        }
        // 既无正文又无思考过程时才移除空 AI 气泡；仅有思考过程则保留并持久化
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
    // 消息级交互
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
