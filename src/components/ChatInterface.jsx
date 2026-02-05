import { useCallback, useState, useLayoutEffect, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { message as antdMessage } from 'antd';
import { ChevronDown, Upload, Wifi, WifiOff, RefreshCw, Plus } from 'lucide-react';
import {
  useChat,
  toConversation,
  useNetworkStatus,
  getMessageVersions,
  getActiveVersionIndex,
} from '../hooks';
import { captureChatTarget } from '../apis/chat';
import { classifyError } from '../utils/errorDisplay';
import { extractArtifactsFromText } from '../utils/artifacts';
import { estimateContentTokens } from '../utils/context';
import {
  readImageFile,
  readAttachmentFile,
  buildUserContent,
  isSupportedFile,
} from '../utils/attachments';
import { isLikelyVisionModel } from '../utils/modelCapabilities';
import Sidebar from '../components/Sidebar';
import ChatMessage from '../components/ChatMessage';
import ChatHeader from '../components/ChatHeader';
import ChatInput from '../components/ChatInput';
import SystemPromptModal from '../components/SystemPromptModal';
import SettingsModal from '../components/SettingsModal';
import ArtifactPanel from '../components/ArtifactPanel';
import ContextSummaryBar from '../components/ContextSummaryBar';
import { useTheme } from '../contexts/ThemeContext';
import {
  createSession,
  setSessionSystemPrompt,
} from '../store/db';
import {
  useLlmConfig,
  resolveCurrentModel,
  resolveProviderName,
  saveConfig,
} from '../store/llmConfig';
import { getDemoPrompts } from '../constants/demoReplies';
import { getPromptTemplates } from '../constants/promptTemplates';
import { useLanguage } from '../hooks';

const SIDEBAR_COLLAPSED_KEY = 'sidebar_collapsed';

const ChatInterface = () => {
  const { chatId } = useParams(); // /c/:chatId 时有值，/new 时无值
  const navigate = useNavigate();
  // 直接从路由参数派生，天然避免"sessionId 先是 null 再变成 chatId"的中间态——
  // 那个中间态会让空会话欢迎页闪现一下再切回消息列表（页面抖动）
  const sessionId = chatId || null;
  const activeSessionIdRef = useRef(sessionId);
  useLayoutEffect(() => {
    activeSessionIdRef.current = sessionId;
    return () => {
      activeSessionIdRef.current = undefined;
    };
  }, [sessionId]);
  // 用于触发 Sidebar 重新加载会话列表
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);

  // 订阅配置中心：设置弹窗或模型切换器改动后，这里即时拿到新模型，无需刷新页面
  const llmConfig = useLlmConfig();
  const currentModel = resolveCurrentModel();
  const thinkEnabled = Boolean(llmConfig.think);
  const reasoningEffort = llmConfig.reasoningEffort || 'medium';

  const handleToggleThink = useCallback(() => {
    saveConfig({ think: !llmConfig.think });
  }, [llmConfig.think]);

  const handleChangeReasoningEffort = useCallback((nextEffort) => {
    saveConfig({ reasoningEffort: nextEffort });
  }, []);

  // 会话有更新（完成一次回复 / 取消时保存了部分内容）时，刷新 Sidebar 的会话列表
  const handleSessionTouched = useCallback(() => {
    setSidebarRefreshKey((k) => k + 1);
  }, []);

  const [isSystemPromptOpen, setIsSystemPromptOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [sysPreviewOpen, setSysPreviewOpen] = useState(false);
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const [activeArtifactId, setActiveArtifactId] = useState(null);
  const [manualArtifact, setManualArtifact] = useState(null);
  const [isArtifactWide, setIsArtifactWide] = useState(false);
  const dismissedArtifactsRef = useRef(new Set());
  const autoOpenedArtifactsRef = useRef(new Set());

  useEffect(() => {
    setSysPreviewOpen(false);
    setActiveArtifactId(null);
    setManualArtifact(null);
    setIsArtifactWide(false);
    dismissedArtifactsRef.current.clear();
    autoOpenedArtifactsRef.current.clear();
    if (!sessionId && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      setComposerFocusSignal((n) => n + 1);
    }
  }, [sessionId]);

  const { classes, isDark } = useTheme();
  const { t } = useLanguage();

  const {
    systemPrompt,
    setSystemPrompt,
    compressionState,
    messages,
    input,
    setInput,
    isStreaming,
    isCompressing,
    canCompress,
    compressContext,
    handleChatCompletion,
    messagesEndRef,
    cancelChatCompletion,
    hasMore,
    isLoadingMore,
    loadMoreMessages,
    loadError,
    retryLoadMessages,
    initialLoaded,
    canContinue,
    regenerate,
    switchVersion,
    branchFromMessage,
    editAndResend,
    continueGeneration,
    deleteMessage,
    autoFollowRef,
    contextStats,
  } = useChat(currentModel, sessionId, handleSessionTouched);

  const handleSystemPromptChange = useCallback(
    (next) => {
      setSystemPrompt(next);
      if (!next.trim()) setSysPreviewOpen(false);
      if (sessionId) {
        setSessionSystemPrompt(sessionId, next).catch((error) => {
          console.error('Error saving system prompt:', error);
          antdMessage.warning(t('systemPromptSaveFailed'));
        });
      }
    },
    [sessionId, t, setSystemPrompt]
  );

  const { isOnline, justReconnected } = useNetworkStatus();

  const handleUpdateSummaryText = (editedText) => compressContext({ editedText });
  const handleClearSummary = () => compressContext({ editedText: '' });

  const handleBranchFromMessage = useCallback(
    async (messageId) => {
      const nextSession = await branchFromMessage(messageId);
      if (nextSession?.id) {
        antdMessage.success(t('branchCreated'));
        navigate(`/c/${nextSession.id}`);
      }
    },
    [branchFromMessage, navigate, t]
  );

  // 从当前会话的所有助手回复中实时汇总可预览文档/代码产生物（随流式输出与版本切换动态更新）
  const conversationArtifacts = useMemo(() => {
    const list = [];
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      if (!msg || msg.isUser || !msg.text) continue;
      const isMsgStreaming = isStreaming && i === messages.length - 1;
      const extracted = extractArtifactsFromText(msg.text, msg.id);
      for (const art of extracted) {
        if (art.collapsed || art.kind !== 'code' || art.id === activeArtifactId) {
          list.push({
            ...art,
            isComplete: isMsgStreaming ? art.isComplete : true,
          });
        }
      }
    }
    return list;
  }, [messages, isStreaming, activeArtifactId]);

  const activeArtifact = useMemo(() => {
    if (!activeArtifactId) return null;
    const fromConv = conversationArtifacts.find((a) => a.id === activeArtifactId);
    if (fromConv) return fromConv;
    if (manualArtifact?.id === activeArtifactId) {
      const msgIdx = messages.findIndex((m) => m.id === manualArtifact.messageId);
      if (msgIdx !== -1 && messages[msgIdx]?.text) {
        const fresh = extractArtifactsFromText(messages[msgIdx].text, manualArtifact.messageId).find(
          (a) => a.id === activeArtifactId
        );
        if (fresh) {
          const isMsgStreaming = isStreaming && msgIdx === messages.length - 1;
          return { ...fresh, isComplete: isMsgStreaming ? fresh.isComplete : true };
        }
      }
      return manualArtifact;
    }
    return null;
  }, [activeArtifactId, conversationArtifacts, manualArtifact, messages, isStreaming]);

  const scrollContainerRef = useRef(null);
  const panelAnchorRef = useRef(null);
  const panelTriggerRef = useRef(null);
  const previewOpen = Boolean(activeArtifact);
  const [panelFullscreen, setPanelFullscreen] = useState(false);

  // 分屏改变行宽。每次变更前记住当前阅读的消息，保留用户在分屏期间主动滚动到的新位置。
  const rememberReadingPosition = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight <= 1;
    panelAnchorRef.current = { sessionId, atBottom };
    if (atBottom) return;

    const top = container.getBoundingClientRect().top;
    for (const row of container.querySelectorAll('.message-row')) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom <= top || !rect.height) continue;
      // 长消息换行后高度会变。保留已读比例，若消息还在视口下方则保留上方间距。
      const gap = Math.max(0, rect.top - top);
      const progress = Math.max(0, top - rect.top) / rect.height;
      panelAnchorRef.current = { sessionId, row, gap, progress };
      break;
    }
  }, [sessionId]);

  const openArtifact = useCallback((artifact) => {
    if (!artifact?.id) return;
    if (!previewOpen) {
      panelTriggerRef.current = document.activeElement;
      rememberReadingPosition();
    }
    dismissedArtifactsRef.current.delete(artifact.id);
    setManualArtifact(artifact);
    setActiveArtifactId(artifact.id);
  }, [previewOpen, rememberReadingPosition]);

  const closeArtifactPanel = useCallback(() => {
    rememberReadingPosition();
    if (activeArtifactId) {
      dismissedArtifactsRef.current.add(activeArtifactId);
    }
    setActiveArtifactId(null);
    setManualArtifact(null);
    setIsArtifactWide(false);
  }, [activeArtifactId, rememberReadingPosition]);

  const toggleArtifactPanel = useCallback(() => {
    if (activeArtifact) {
      closeArtifactPanel();
      return;
    }
    const latest = conversationArtifacts[conversationArtifacts.length - 1];
    if (latest) openArtifact(latest);
  }, [activeArtifact, conversationArtifacts, closeArtifactPanel, openArtifact]);

  // 桌面端流式生成出新的文档/HTML/SVG/长代码卡片时仅首次自动展开，不打断用户关闭或切换
  useEffect(() => {
    if (!isStreaming) return;
    if (typeof window !== 'undefined' && window.innerWidth < 1024) return;
    const lastMsg = messages[messages.length - 1];
    if (!lastMsg || lastMsg.isUser || !lastMsg.text) return;
    const newest = extractArtifactsFromText(lastMsg.text, lastMsg.id).filter((a) => a.collapsed);
    const target = newest[newest.length - 1];
    if (!target) return;
    if (dismissedArtifactsRef.current.has(target.id) || autoOpenedArtifactsRef.current.has(target.id)) {
      return;
    }
    autoOpenedArtifactsRef.current.add(target.id);
    if (!previewOpen) rememberReadingPosition();
    setActiveArtifactId(target.id);
    setManualArtifact(target);
  }, [messages, isStreaming, previewOpen, rememberReadingPosition]);

  // 待发送附件：图片（vision 输入）与文件（文本提取注入上下文）
  const [pendingImages, setPendingImages] = useState([]);
  const [pendingFiles, setPendingFiles] = useState([]);
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);
  const prevSessionIdRef = useRef(sessionId);

  useEffect(() => {
    const prev = prevSessionIdRef.current;
    prevSessionIdRef.current = sessionId;
    if (prev !== sessionId && (prev !== null || !sessionId)) {
      setPendingImages([]);
      setPendingFiles([]);
    }
  }, [sessionId]);

  const addFiles = useCallback(async (fileList) => {
    const MAX_IMAGES = 6;
    const MAX_FILE_SIZE = 20 * 1024 * 1024;
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setIsReadingFiles(true);
    try {
      for (const file of files) {
        // 拖拽/粘贴可绕过 <input accept>，这里统一做格式白名单拦截
        if (!isSupportedFile(file)) {
          antdMessage.warning(t('fileUnsupported', { name: file.name }));
          continue;
        }
        if (file.size > MAX_FILE_SIZE) {
          antdMessage.warning(t('fileTooLarge', { name: file.name }));
          continue;
        }
        if (file.type.startsWith('image/')) {
          const img = await readImageFile(file);
          setPendingImages((prev) => {
            if (prev.length >= MAX_IMAGES) {
              antdMessage.warning(t('maxImages', { n: MAX_IMAGES }));
              return prev;
            }
            return [...prev, img];
          });
        } else {
          const att = await readAttachmentFile(file);
          setPendingFiles((prev) => [...prev, att]);
        }
      }
    } catch (error) {
      antdMessage.error(t('fileParseError', { msg: error.message }));
    } finally {
      setIsReadingFiles(false);
    }
  }, [t]);

  const removePendingImage = useCallback(
    (index) => setPendingImages((prev) => prev.filter((_, i) => i !== index)),
    []
  );
  const removePendingFile = useCallback(
    (index) => setPendingFiles((prev) => prev.filter((_, i) => i !== index)),
    []
  );

  // 同步发送锁 + UI 提交态：防止建会话/写库期间双击或连按 Enter 创建重复会话或双发消息
  const isSendingRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const sendMessage = useCallback(
    async (text) => {
      if (isSendingRef.current || isStreaming || isCompressing) return;
      if (sessionId && !initialLoaded) return;

      const hasAttachments = pendingImages.length > 0 || pendingFiles.length > 0;
      if (!text.trim() && !hasAttachments) return;

      // 超长输入前置拦截：十几万字的粘贴直接发出去只会浪费请求（多半被上游拒绝），
      // 渲染超长用户气泡也可能卡住页面。提示用户改走文件上传（有截断保护）
      const MAX_INPUT_CHARS = 60000;
      if (text.length > MAX_INPUT_CHARS) {
        antdMessage.warning(
          t('msgTooLong', {
            len: text.length.toLocaleString(),
            max: MAX_INPUT_CHARS.toLocaleString(),
          })
        );
        return;
      }

      if (!globalThis.crypto?.subtle) {
        antdMessage.error(t('secureChatRequired'));
        return;
      }

      isSendingRef.current = true;
      setIsSubmitting(true);
      try {
        const target = captureChatTarget(currentModel);
        // 如果是新对话，先在 DB 创建 session 再跳转
        let activeSessionId = sessionId;
        let isNewSession = false;
        if (!activeSessionId) {
          const session = await createSession(t('newChatTitle'), currentModel, systemPrompt);
          if (activeSessionIdRef.current !== sessionId) return;
          activeSessionId = session.id;
          isNewSession = true;
          // 跳转到持久化 URL（路由变化会触发 useEffect 更新 sessionId state）
          navigate(`/c/${activeSessionId}`, { replace: true });
          setSidebarRefreshKey((k) => k + 1);
        }

        const imagesToSend = pendingImages;
        const filesToSend = pendingFiles;
        const baseHistory = isNewSession ? [] : toConversation(messages);
        const conversation = [
          ...baseHistory,
          { role: 'user', content: buildUserContent(text, imagesToSend, filesToSend) },
        ];

        // 可选自动压缩：达到设定阈值（计入即将发送的消息 token）且存在可压缩旧轮次时先压缩再发送；失败自动降级裁剪不阻塞发送
        let compressionOverride = null;
        const outgoingContent = conversation.at(-1).content;
        const projectedTokens = (contextStats?.keptTokens || 0) + estimateContentTokens(outgoingContent);
        const budget = contextStats?.budget || llmConfig.contextTokens || 8000;
        if (
          !isNewSession &&
          llmConfig.autoCompress &&
          canCompress &&
          !contextStats?.boundaryMissing &&
          projectedTokens >= budget * (llmConfig.compressThreshold || 0.8)
        ) {
          const result = await compressContext({ silent: true, target });
          if (result.cancelled || activeSessionIdRef.current !== activeSessionId) return;
          compressionOverride = result.next;
        }

        // 发送新消息时无条件恢复滚动跟随
        autoFollowRef.current = true;
        // 新建会话时直接传入 activeSessionId，绕过 state 异步更新避免竞态
        await handleChatCompletion(text, conversation, isNewSession ? activeSessionId : undefined, {
          target,
          images: imagesToSend,
          attachments: filesToSend,
          rawMessagesOverride: isNewSession ? [] : messages,
          onAccepted: () => {
            setPendingImages((list) => list.filter((image) => !imagesToSend.includes(image)));
            setPendingFiles((list) => list.filter((file) => !filesToSend.includes(file)));
          },
          ...(compressionOverride ? { compressionOverride } : {}),
        });
      } catch (error) {
        console.error('Error sending message:', error);
        antdMessage.error(classifyError(error, t).title || t('sendChatFailed'));
      } finally {
        isSendingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [
      messages,
      sessionId,
      initialLoaded,
      isStreaming,
      isCompressing,
      currentModel,
      systemPrompt,
      handleChatCompletion,
      navigate,
      setSidebarRefreshKey,
      pendingImages,
      pendingFiles,
      autoFollowRef,
      llmConfig.autoCompress,
      llmConfig.compressThreshold,
      llmConfig.contextTokens,
      canCompress,
      compressContext,
      contextStats,
      t,
    ]
  );

  const handleSubmit = useCallback(
    async (e) => {
      e.preventDefault();
      if (isStreaming) {
        cancelChatCompletion();
        return;
      }
      if (isSendingRef.current || (sessionId && !initialLoaded)) return;
      sendMessage(input);
    },
    [input, isStreaming, sessionId, initialLoaded, sendMessage, cancelChatCompletion]
  );

  // 只有明确标为「查看示例」的演示会直接运行，普通模板先填入草稿。
  const handlePromptClick = useCallback(
    (item) => {
      if (isStreaming || isSendingRef.current || (sessionId && !initialLoaded)) return;
      if (item.prefill) {
        const previous = getPromptTemplates(t).find(({ prompt }) => input.startsWith(prompt));
        setInput(item.prompt + input.slice(previous?.prompt.length ?? 0));
        setComposerFocusSignal((n) => n + 1);
        return;
      }
      sendMessage(item.prompt);
    },
    [isStreaming, sessionId, initialLoaded, sendMessage, input, setInput, t]
  );

  // 首屏加载完成（initialLoaded）之前不当作"空对话"处理；
  // 历史记录加载失败时优先展示错误卡片而不是空状态欢迎页
  const showLoadError = Boolean(sessionId && loadError);
  const showEmptyState =
    !showLoadError && initialLoaded && !isLoadingMore && messages.length === 0 && !isStreaming;

  const [isSidebarOpen, setIsSidebarOpen] = useState(null);
  const [sidebarAsDrawer, setSidebarAsDrawer] = useState(false);
  const drawerOpen = sidebarAsDrawer && isSidebarOpen;

  // 屏幕阅读器播报：不给流式区域挂 aria-live（每个字符都会触发一次播报，
  // 体验灾难），改为生成结束时在隐藏的 live region 播报一次完成事件
  const [srAnnouncement, setSrAnnouncement] = useState('');
  const prevStreamingRef = useRef(false);
  useEffect(() => {
    if (prevStreamingRef.current && !isStreaming) {
      setSrAnnouncement(t('srDone'));
    } else if (!prevStreamingRef.current && isStreaming) {
      setSrAnnouncement(t('srGenerating'));
    }
    prevStreamingRef.current = isStreaming;
  }, [isStreaming, t]);

  // 分屏放不下三栏时，历史记录临时变为抽屉，不覆盖用户的桌面偏好。
  const setSidebarVisible = useCallback((open) => {
    setIsSidebarOpen(open);
    if (!sidebarAsDrawer) localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(!open));
  }, [sidebarAsDrawer]);
  const toggleSidebar = useCallback(() => setSidebarVisible(!isSidebarOpen), [isSidebarOpen, setSidebarVisible]);
  const openSidebar = useCallback(() => setSidebarVisible(true), [setSidebarVisible]);
  const closeSidebar = useCallback(() => setSidebarVisible(false), [setSidebarVisible]);

  useLayoutEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const threeColumns = window.matchMedia('(min-width: 1440px)');
    const applyLayout = () => {
      const drawer = !desktop.matches || (previewOpen && (!threeColumns.matches || isArtifactWide));
      setPanelFullscreen(previewOpen && !desktop.matches);
      setSidebarAsDrawer(drawer);
      setIsSidebarOpen(!drawer && localStorage.getItem(SIDEBAR_COLLAPSED_KEY) !== 'true');
    };
    applyLayout();
    desktop.addEventListener('change', applyLayout);
    threeColumns.addEventListener('change', applyLayout);
    return () => {
      desktop.removeEventListener('change', applyLayout);
      threeColumns.removeEventListener('change', applyLayout);
    };
  }, [previewOpen, isArtifactWide]);

  useLayoutEffect(() => {
    const anchor = panelAnchorRef.current;
    panelAnchorRef.current = null;
    const container = scrollContainerRef.current;
    if (!previewOpen) {
      if (anchor?.sessionId === sessionId && document.activeElement === document.body) {
        panelTriggerRef.current?.focus({ preventScroll: true });
      }
      panelTriggerRef.current = null;
    }
    if (!container || !anchor || anchor.sessionId !== sessionId) return;
    const restore = () => {
      if (anchor.atBottom) {
        container.scrollTop = container.scrollHeight;
      } else if (anchor.row && container.contains(anchor.row)) {
        const rect = anchor.row.getBoundingClientRect();
        const offset = rect.top - container.getBoundingClientRect().top;
        container.scrollTop += offset + rect.height * anchor.progress - anchor.gap;
      }
    };
    restore();
    // 历史栏可能在同一帧改为抽屉，等列宽稳定后再校正一次。
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [previewOpen, isArtifactWide, sessionId]);

  // 全局快捷键：Cmd/Ctrl+Shift+S 切换侧边栏，Esc 在无弹窗/菜单时停止流式生成
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        isStreaming &&
        !drawerOpen &&
        !activeArtifact &&
        !isSystemPromptOpen &&
        !isSettingsOpen &&
        !document.querySelector('.ant-modal-wrap:not([style*="display: none"])')
      ) {
        cancelChatCompletion();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [toggleSidebar, isStreaming, activeArtifact, drawerOpen, isSystemPromptOpen, isSettingsOpen, cancelChatCompletion]);

  const sentinelRef = useRef(null);
  const prevScrollHeightRef = useRef(0);
  const prevScrollTopRef = useRef(0);
  const shouldAdjustScrollRef = useRef(false);
  const initialScrollDoneForRef = useRef(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  useEffect(() => {
    initialScrollDoneForRef.current = null;
    setShowScrollToBottom(false);
  }, [sessionId]);

  // 当加载更多历史消息时，记录当前滚动位置和容器高度
  const handleLoadMore = useCallback(async () => {
    const container = scrollContainerRef.current;
    if (container) {
      prevScrollHeightRef.current = container.scrollHeight;
      prevScrollTopRef.current = container.scrollTop;
    }
    shouldAdjustScrollRef.current = true;
    const loadedCount = await loadMoreMessages();
    if (!loadedCount) {
      // 没有加载到新内容（已经是最后一页/请求失败），不需要做滚动校正
      shouldAdjustScrollRef.current = false;
    }
  }, [loadMoreMessages]);

  // 监听 sentinel 元素，实现向上滚动触底/触顶时加载更多
  useEffect(() => {
    if (!hasMore || isLoadingMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          handleLoadMore();
        }
      },
      {
        root: scrollContainerRef.current,
        threshold: 0.1,
      }
    );

    const currentSentinel = sentinelRef.current;
    if (currentSentinel) {
      observer.observe(currentSentinel);
    }

    return () => {
      if (currentSentinel) {
        observer.unobserve(currentSentinel);
      }
    };
  }, [hasMore, isLoadingMore, handleLoadMore]);

  // 在 DOM 重新渲染后执行，校正滚动高度，防跳动（滚动锚定）
  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (container && shouldAdjustScrollRef.current) {
      shouldAdjustScrollRef.current = false;
      const newScrollHeight = container.scrollHeight;
      const heightDifference = newScrollHeight - prevScrollHeightRef.current;
      container.scrollTop = prevScrollTopRef.current + heightDifference;
    }
  }, [messages]);

  // 单一滚动控制器：切换会话首次加载瞬间定位到底部；流式/新消息时按跟随开关直达底部，避免双重 smooth 滚动竞争
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    if (messages.length === 0) {
      setShowScrollToBottom(false);
      return;
    }

    if (initialLoaded && sessionId && initialScrollDoneForRef.current !== sessionId) {
      initialScrollDoneForRef.current = sessionId;
      container.scrollTop = container.scrollHeight;
      autoFollowRef.current = true;
      setShowScrollToBottom(false);
      return;
    }

    if (isLoadingMore || shouldAdjustScrollRef.current) return;
    if (!autoFollowRef.current) return;
    container.scrollTop = container.scrollHeight;
  }, [messages, initialLoaded, sessionId, isLoadingMore, autoFollowRef]);

  const layoutReady = isSidebarOpen !== null;
  // 滚动跟随开关：
  // - 用户滚轮向上 / 触摸拖动 → 视为主动离开底部，停止跟随；
  // - 滚回底部附近（<48px）→ 恢复跟随；
  // - 距离底部 >120px 时展示"回到底部"悬浮按钮。
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const distanceToBottom = () =>
      container.scrollHeight - container.scrollTop - container.clientHeight;

    const onWheel = (e) => {
      if (e.deltaY < 0) autoFollowRef.current = false;
    };
    const onTouchMove = () => {
      if (distanceToBottom() > 120) autoFollowRef.current = false;
    };
    const onScroll = () => {
      const dist = distanceToBottom();
      if (dist < 48) autoFollowRef.current = true;
      setShowScrollToBottom(dist > 120);
    };

    container.addEventListener('wheel', onWheel, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: true });
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('scroll', onScroll);
    };
  }, [autoFollowRef, layoutReady]);

  const scrollToBottom = useCallback(() => {
    autoFollowRef.current = true;
    setShowScrollToBottom(false);
    const container = scrollContainerRef.current;
    if (container) {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    }
  }, [autoFollowRef]);

  const hasDragFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');

  const handleDragEnter = (e) => {
    if (!hasDragFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (e) => {
    if (!hasDragFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e) => {
    if (!hasDragFiles(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e) => {
    if (!hasDragFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    if (e.dataTransfer?.files?.length) {
      addFiles(e.dataTransfer.files);
    }
  };

  const providerMode = resolveProviderName();
  const isDemo = providerMode === 'demo';
  const suggestions = isDemo ? getDemoPrompts(t) : getPromptTemplates(t);
  const showSuggestions = !isDemo || (!input && !pendingImages.length && !pendingFiles.length && !isReadingFiles);

  // 多模型会话识别：会话内出现多个不同模型时，直接展示模型标识，无需悬停
  const hasMultipleModels = useMemo(() => {
    const models = new Set();
    for (const m of messages) {
      if (m && !m.isUser && m.model) models.add(m.model);
      if (models.size > 1) return true;
    }
    return false;
  }, [messages]);

  const handleCompressAndRetry = useCallback(async () => {
    const expectedId = activeSessionIdRef.current;
    const target = captureChatTarget(currentModel);
    const { next: compressed } = await compressContext({ target });
    if (!compressed || activeSessionIdRef.current !== expectedId) return;
    await regenerate({ target, compressionOverride: compressed });
  }, [compressContext, regenerate, currentModel]);

  const compressedBoundaryIdx = useMemo(() => {
    if (!compressionState.contextSummary || !compressionState.compressedUntilId) return -1;
    return messages.findIndex((m) => m && m.id === compressionState.compressedUntilId);
  }, [messages, compressionState.contextSummary, compressionState.compressedUntilId]);

  if (!layoutReady) return null;

  return (
    <div className={`flex app-full-height ${classes.bg} ${classes.text} ${classes.themeTransition}`}>
      {drawerOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/40"
          onClick={closeSidebar}
          aria-hidden="true"
        />
      )}
      <Sidebar
        isOpen={isSidebarOpen}
        asDrawer={sidebarAsDrawer}
        onClose={closeSidebar}
        onOpen={openSidebar}
        refreshKey={sidebarRefreshKey}
      />
      <div aria-live="polite" role="status" className="sr-only">
        {srAnnouncement}
      </div>
      <div inert={drawerOpen || (previewOpen && panelFullscreen) ? '' : undefined} className="relative flex-1 flex flex-col overflow-hidden min-w-0">
        <ChatHeader
          toggleSidebar={toggleSidebar}
          isSidebarOpen={isSidebarOpen}
          onNewChat={() => navigate('/new')}
          artifactCount={conversationArtifacts.length}
          isArtifactPanelOpen={Boolean(activeArtifact)}
          onToggleArtifactPanel={toggleArtifactPanel}
        />
        {(!isOnline || justReconnected) && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center justify-center gap-2 border-b px-4 py-2 text-xs font-medium transition-colors duration-150 ${
              !isOnline
                ? isDark
                  ? 'border-[#5a3b34] bg-[#2a1f1c] text-[#f3dcd6]'
                  : 'border-[#e4cbc4] bg-[#f8efec] text-[#7a291e]'
                : `${classes.hairline} ${classes.accentSoft}`
            }`}
          >
            {!isOnline ? (
              <WifiOff size={14} strokeWidth={1.6} className="shrink-0" />
            ) : (
              <Wifi size={14} strokeWidth={1.6} className="shrink-0" />
            )}
            <span>{!isOnline ? t('networkOfflineBanner') : t('networkRestoredBanner')}</span>
          </div>
        )}
        <div
          className="relative flex-1 min-h-0 flex flex-col overflow-hidden"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className="relative flex-1 min-h-0 flex flex-col">
            <div ref={scrollContainerRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 md:px-8">
              <div className="max-w-[720px] mx-auto min-h-full pt-6 pb-8 flex flex-col">
                {/* 加载更多的哨兵元素：只在首屏加载完成后渲染 */}
                {initialLoaded && hasMore && !showLoadError && <div ref={sentinelRef} className="h-px" />}
                {showLoadError && (() => {
                  const historyErr = classifyError(loadError, t);
                  return (
                    <div className="flex flex-1 items-center justify-center py-12">
                      <div
                        role="alert"
                        className={`w-full max-w-[440px] rounded-[10px] border px-5 py-5 space-y-3 text-center ${
                          isDark
                            ? 'bg-[#2a1f1c] border-[#5a3b34]'
                            : 'bg-[#f8efec] border-[#e4cbc4]'
                        }`}
                      >
                        <div className={`text-sm font-semibold ${isDark ? 'text-[#f3dcd6]' : 'text-[#5b2017]'}`}>
                          {t('loadHistoryFailed')}
                        </div>
                        <p className={`text-xs leading-5 ${classes.mutedText}`}>
                          {historyErr.suggestion || historyErr.title}
                        </p>
                        <div className="flex items-center justify-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={retryLoadMessages}
                            className={`inline-flex items-center gap-1.5 rounded-[8px] px-3.5 py-2 text-xs font-medium transition-colors duration-150 ${classes.accentBtn} ${classes.focusRing}`}
                          >
                            <RefreshCw size={13} strokeWidth={1.6} />
                            <span>{t('retry')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate('/new')}
                            className={`inline-flex items-center gap-1.5 rounded-[8px] border px-3.5 py-2 text-xs font-medium transition-colors duration-150 ${classes.border} ${classes.text} ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            <Plus size={13} strokeWidth={1.6} />
                            <span>{t('newChat')}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}
                {showEmptyState && (
                  <div className="flex flex-1 flex-col items-center justify-center pt-4 pb-12">
                    <div className="w-full max-w-[680px] flex flex-col items-center text-center">
                      <h1 className="font-editorial-serif text-2xl sm:text-[30px] mb-6 select-none">
                        {t('welcome')}
                      </h1>
                      <ChatInput
                        embedded
                        input={input}
                        setInput={setInput}
                        handleSubmit={handleSubmit}
                        isStreaming={isStreaming}
                        isSubmitting={isSubmitting || isCompressing || (Boolean(sessionId) && !initialLoaded)}
                        pendingImages={pendingImages}
                        pendingFiles={pendingFiles}
                        onAddFiles={addFiles}
                        onRemoveImage={removePendingImage}
                        onRemoveFile={removePendingFile}
                        isReadingFiles={isReadingFiles}
                        visionWarning={pendingImages.length > 0 && !isLikelyVisionModel(currentModel)}
                        contextStats={contextStats}
                        showSystemPrompt={true}
                        hasSystemPrompt={Boolean(systemPrompt)}
                        onOpenSystemPrompt={() => setIsSystemPromptOpen(true)}
                        thinkEnabled={thinkEnabled}
                        reasoningEffort={reasoningEffort}
                        onToggleThink={handleToggleThink}
                        onChangeReasoningEffort={handleChangeReasoningEffort}
                        focusSignal={composerFocusSignal}
                      />
                      {showSuggestions && (
                        <div className="mt-4 grid w-full max-w-[360px] grid-cols-2 gap-2 sm:flex sm:max-w-none sm:flex-wrap sm:justify-center">
                          {suggestions.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handlePromptClick(item)}
                              className={`inline-flex min-h-10 sm:min-h-8 min-w-0 items-center justify-center gap-1.5 rounded-full border px-2 sm:px-3 py-1 text-xs transition-colors duration-150 ease-out ${classes.hairline} ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                            >
                              <item.icon size={13} strokeWidth={1.6} className="shrink-0" />
                              <span className="truncate">{item.title}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {(Boolean(systemPrompt.trim()) || isDemo) && (
                        <div className={`mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs ${classes.tertiaryText}`}>
                          {Boolean(systemPrompt.trim()) && (
                            <button
                              type="button"
                              onClick={() => setSysPreviewOpen((v) => !v)}
                              aria-expanded={sysPreviewOpen}
                              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 transition-colors duration-150 ${classes.buttonHover} ${classes.focusRing}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${classes.accentDot}`}
                                aria-hidden="true"
                              />
                              <span>{t('systemPromptActive')}</span>
                              <ChevronDown
                                size={12}
                                strokeWidth={1.6}
                                className={`transition-transform duration-150 ${sysPreviewOpen ? 'rotate-180' : ''}`}
                              />
                            </button>
                          )}
                          {Boolean(systemPrompt.trim()) && isDemo && (
                            <span aria-hidden="true">·</span>
                          )}
                          {isDemo && (
                            <div className="inline-flex items-center gap-2 py-1">
                              <span>{t('demoModeBanner')}</span>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => setIsSettingsOpen(true)}
                                className={`underline underline-offset-4 transition-colors duration-150 ${
                                  isDark ? 'hover:text-[#f3efe7]' : 'hover:text-[#1f1d1a]'
                                } ${classes.focusRing}`}
                              >
                                {t('configureModel')}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                      {sysPreviewOpen && Boolean(systemPrompt.trim()) && (
                        <div
                          className={`mt-3 w-full max-w-[520px] rounded-[10px] border px-4 py-3 text-left text-xs leading-6 ${classes.panel} ${classes.hairline} ${classes.mutedText}`}
                        >
                          <div className="whitespace-pre-wrap break-words">{systemPrompt.trim()}</div>
                          <div className="mt-2 flex justify-end">
                            <button
                              type="button"
                              onClick={() => setIsSystemPromptOpen(true)}
                              className={`underline underline-offset-4 transition-colors ${
                                isDark ? 'hover:text-[#f3efe7]' : 'hover:text-[#1f1d1a]'
                              } ${classes.focusRing}`}
                            >
                              {t('edit')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {compressionState.contextSummary && compressedBoundaryIdx < 0 && messages.length > 0 && (
                  <ContextSummaryBar
                    contextSummary={compressionState.contextSummary}
                    compressedCount={compressionState.compressedCount}
                    savedTokens={contextStats?.savedTokens || 0}
                    canCompress={canCompress}
                    boundaryMissing={Boolean(contextStats?.boundaryMissing)}
                    isCompressing={isCompressing}
                    disabled={isStreaming}
                    onCompressMore={() => compressContext()}
                    onUpdateSummary={handleUpdateSummaryText}
                    onClearSummary={handleClearSummary}
                  />
                )}
                {messages.map((message, index) => (
                  <div key={message.id}>
                    <ChatMessage
                      messageId={message.id}
                      message={message.text}
                      reasoning={message.reasoning}
                      thinkingMs={message.thinkingMs}
                      model={message.model}
                      showModelLabel={hasMultipleModels && !message.isUser && Boolean(message.model)}
                      errorMessage={message.errorMessage}
                      isUser={message.isUser}
                      isError={message.isError}
                      isStreaming={isStreaming}
                      isTyping={!message.isUser && index === messages.length - 1 && isStreaming}
                      isLast={index === messages.length - 1}
                      canContinue={canContinue}
                      canCompress={canCompress && !contextStats?.boundaryMissing}
                      isCompressing={isCompressing}
                      onCompressAndRetry={handleCompressAndRetry}
                      images={message.images}
                      attachments={message.attachments}
                      usage={message.usage}
                      versionCount={message.isUser ? 1 : getMessageVersions(message).length}
                      activeVersionIndex={message.isUser ? 0 : getActiveVersionIndex(message)}
                      onSelectVersion={switchVersion}
                      onBranch={handleBranchFromMessage}
                      onRegenerate={regenerate}
                      onContinue={continueGeneration}
                      onEdit={editAndResend}
                      onDelete={deleteMessage}
                      onOpenSettings={() => setIsSettingsOpen(true)}
                      onNewChat={() => navigate('/new')}
                      activeArtifactId={activeArtifactId}
                      onOpenArtifact={openArtifact}
                    />
                    {compressedBoundaryIdx === index && compressionState.contextSummary && (
                      <ContextSummaryBar
                        contextSummary={compressionState.contextSummary}
                        compressedCount={compressionState.compressedCount}
                        savedTokens={contextStats?.savedTokens || 0}
                        canCompress={canCompress}
                        isCompressing={isCompressing}
                        disabled={isStreaming}
                        onCompressMore={() => compressContext()}
                        onUpdateSummary={handleUpdateSummaryText}
                        onClearSummary={handleClearSummary}
                      />
                    )}
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>
            </div>
            {showScrollToBottom && !showEmptyState && (
              <button
                type="button"
                onClick={scrollToBottom}
                aria-label={t('scrollToBottom')}
                title={t('scrollToBottom')}
                className={`absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border transition-all duration-150 active:scale-95 ${classes.elevated} ${classes.border} ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing} ${
                  isDark
                    ? 'shadow-[0_4px_12px_rgba(0,0,0,0.4)]'
                    : 'shadow-[0_2px_8px_rgba(24,24,22,0.10)]'
                }`}
              >
                <ChevronDown size={15} strokeWidth={1.6} />
              </button>
            )}
          </div>
          {isDraggingFiles && (
            <div
              className={`pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-2 rounded-[14px] border-2 border-dashed border-current ${classes.accentText} ${
                isDark ? 'bg-[#191816]/[.88]' : 'bg-[#f7f5f0]/[.88]'
              }`}
            >
              <Upload size={26} strokeWidth={1.6} />
              <span className="text-sm font-medium">{t('dropFilesHere')}</span>
            </div>
          )}
          {!showEmptyState && (
            <ChatInput
              input={input}
              setInput={setInput}
              handleSubmit={handleSubmit}
              isStreaming={isStreaming}
              isSubmitting={isSubmitting || isCompressing || (Boolean(sessionId) && !initialLoaded)}
              pendingImages={pendingImages}
              pendingFiles={pendingFiles}
              onAddFiles={addFiles}
              onRemoveImage={removePendingImage}
              onRemoveFile={removePendingFile}
              isReadingFiles={isReadingFiles}
              visionWarning={pendingImages.length > 0 && !isLikelyVisionModel(currentModel)}
              contextStats={contextStats}
              canCompress={canCompress && !contextStats?.boundaryMissing}
              isCompressing={isCompressing}
              onCompressContext={() => compressContext()}
              showSystemPrompt={true}
              hasSystemPrompt={Boolean(systemPrompt)}
              onOpenSystemPrompt={() => setIsSystemPromptOpen(true)}
              thinkEnabled={thinkEnabled}
              reasoningEffort={reasoningEffort}
              onToggleThink={handleToggleThink}
              onChangeReasoningEffort={handleChangeReasoningEffort}
              focusSignal={composerFocusSignal}
            />
          )}
          <SystemPromptModal
            isOpen={isSystemPromptOpen}
            onClose={() => setIsSystemPromptOpen(false)}
            value={systemPrompt}
            onSave={handleSystemPromptChange}
          />
          <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
        </div>
      </div>
      {activeArtifact && (
        <ArtifactPanel
          artifact={activeArtifact}
          artifacts={conversationArtifacts}
          onSelectArtifact={(id) => {
            const target = conversationArtifacts.find((a) => a.id === id);
            if (target) openArtifact(target);
          }}
          onClose={closeArtifactPanel}
          drawerOpen={drawerOpen}
          fullscreen={panelFullscreen}
          isWide={isArtifactWide}
          onToggleWide={() => {
            rememberReadingPosition();
            setIsArtifactWide((w) => !w);
          }}
        />
      )}
    </div>
  );
};

export default ChatInterface;
