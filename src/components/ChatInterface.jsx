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
import { classifyError } from '../utils/errorDisplay';
import { extractArtifactsFromText } from '../utils/artifacts';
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
import { useTheme } from '../contexts/ThemeContext';
import { createSession, getSessionById, setSessionSystemPrompt } from '../store/db';
import {
  useLlmConfig,
  resolveCurrentModel,
  resolveProviderName,
  saveConfig,
} from '../store/llmConfig';
import { DEMO_PROMPTS, DEMO_ERROR_PROMPT } from '../constants/demoReplies';
import { getPromptTemplates } from '../constants/promptTemplates';
import { useLanguage } from '../hooks';

const SIDEBAR_COLLAPSED_KEY = 'sidebar_collapsed';

const ChatInterface = () => {
  const { chatId } = useParams(); // /c/:chatId 时有值，/new 时无值
  const navigate = useNavigate();
  // 直接从路由参数派生，天然避免"sessionId 先是 null 再变成 chatId"的中间态——
  // 那个中间态会让空会话欢迎页闪现一下再切回消息列表（页面抖动）
  const sessionId = chatId || null;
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

  // 每会话系统提示词：支持 /new 发送前预填，创建会话时一并落库；切换会话时从 DB 读取
  const [systemPrompt, setSystemPrompt] = useState('');
  const preserveSystemPromptForRef = useRef(null);
  useEffect(() => {
    let cancelled = false;
    if (!sessionId) {
      setSystemPrompt('');
      return undefined;
    }
    if (preserveSystemPromptForRef.current === sessionId) {
      preserveSystemPromptForRef.current = null;
      return undefined;
    }
    setSystemPrompt('');
    getSessionById(sessionId)
      .then((session) => {
        if (!cancelled) setSystemPrompt(session?.systemPrompt || '');
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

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
    if (!sessionId) {
      setComposerFocusSignal((n) => n + 1);
    }
  }, [sessionId]);

  const { classes, isDark } = useTheme();
  const { t } = useLanguage();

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
    [sessionId, t]
  );

  const { isOnline, justReconnected } = useNetworkStatus();

  const {
    messages,
    input,
    setInput,
    isStreaming,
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
  } = useChat(currentModel, sessionId, handleSessionTouched, systemPrompt);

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

  const openArtifact = useCallback((artifact) => {
    if (!artifact?.id) return;
    dismissedArtifactsRef.current.delete(artifact.id);
    setManualArtifact(artifact);
    setActiveArtifactId(artifact.id);
    if (typeof window !== 'undefined' && window.innerWidth >= 1024 && window.innerWidth < 1440) {
      setIsSidebarOpen(false);
    }
  }, []);

  const closeArtifactPanel = useCallback(() => {
    if (activeArtifactId) {
      dismissedArtifactsRef.current.add(activeArtifactId);
    }
    setActiveArtifactId(null);
    setManualArtifact(null);
  }, [activeArtifactId]);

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
    setActiveArtifactId(target.id);
    setManualArtifact(target);
    if (window.innerWidth < 1440) setIsSidebarOpen(false);
  }, [messages, isStreaming]);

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
      if (isSendingRef.current || isStreaming) return;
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
        // 如果是新对话，先在 DB 创建 session 再跳转
        let activeSessionId = sessionId;
        let isNewSession = false;
        if (!activeSessionId) {
          const session = await createSession(t('newChatTitle'), currentModel, systemPrompt);
          activeSessionId = session.id;
          isNewSession = true;
          if (systemPrompt.trim()) {
            preserveSystemPromptForRef.current = activeSessionId;
          }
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

        // 触发发送前立即清空待发附件（createSession 失败时会走 catch 保留原附件）
        setPendingImages([]);
        setPendingFiles([]);

        // 发送新消息时无条件恢复滚动跟随
        autoFollowRef.current = true;
        // 新建会话时直接传入 activeSessionId，绕过 state 异步更新避免竞态
        await handleChatCompletion(text, conversation, isNewSession ? activeSessionId : undefined, {
          images: imagesToSend,
          attachments: filesToSend,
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
      currentModel,
      systemPrompt,
      handleChatCompletion,
      navigate,
      setSidebarRefreshKey,
      pendingImages,
      pendingFiles,
      autoFollowRef,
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

  // 点击提示词卡片：
  // - 演示模式的 DEMO_PROMPTS 直接发送（保持原行为）；
  // - Prompt 模板（prefill）只填入输入框，等用户补全内容后自己发送
  const handlePromptClick = useCallback(
    (item) => {
      if (isStreaming || isSendingRef.current || (sessionId && !initialLoaded)) return;
      if (item?.prefill) {
        setInput(item.prompt);
        setComposerFocusSignal((n) => n + 1);
        return;
      }
      sendMessage(item?.prompt ?? item);
    },
    [isStreaming, sessionId, initialLoaded, sendMessage, setInput]
  );

  // 首屏加载完成（initialLoaded）之前不当作"空对话"处理；
  // 历史记录加载失败时优先展示错误卡片而不是空状态欢迎页
  const showLoadError = Boolean(sessionId && loadError);
  const showEmptyState =
    !showLoadError && initialLoaded && !isLoadingMore && messages.length === 0 && !isStreaming;

  const [isSidebarOpen, setIsSidebarOpen] = useState(null);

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

  // 桌面端的收起/展开是用户的持久偏好，存 localStorage；
  // 移动端始终是临时抽屉（关闭态默认），不与桌面偏好混用
  const toggleSidebar = useCallback(() => {
    setIsSidebarOpen((prev) => {
      const next = !prev;
      if (window.innerWidth >= 1024) {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(!next));
      }
      return next;
    });
  }, []);

  const openSidebar = useCallback(() => {
    setIsSidebarOpen(true);
    if (window.innerWidth >= 1024) {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, 'false');
    }
  }, []);

  useLayoutEffect(() => {
    // 仅在首次挂载或跨过 1024px 断点时切换侧边栏默认态：
    // 移动端软键盘弹出触发的纯高度 resize（或同档位窗口微调）不会意外关闭抽屉或重新展开侧边栏
    let lastIsDesktop = window.innerWidth >= 1024;
    const applyForDesktopState = (isDesktop) => {
      if (isDesktop) {
        const collapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
        setIsSidebarOpen(!collapsed);
      } else {
        setIsSidebarOpen(false);
      }
    };
    applyForDesktopState(lastIsDesktop);
    const handleResize = () => {
      const nextIsDesktop = window.innerWidth >= 1024;
      if (nextIsDesktop !== lastIsDesktop) {
        lastIsDesktop = nextIsDesktop;
        applyForDesktopState(nextIsDesktop);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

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
  }, [toggleSidebar, isStreaming, activeArtifact, isSystemPromptOpen, isSettingsOpen, cancelChatCompletion]);

  const scrollContainerRef = useRef(null);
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
  }, [autoFollowRef]);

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
  const suggestions = isDemo ? DEMO_PROMPTS : getPromptTemplates(t);

  if (isSidebarOpen === null) return null;

  return (
    <div className={`flex app-full-height ${classes.bg} ${classes.text} ${classes.themeTransition}`}>
      {/* 移动端侧边栏遮罩：突出侧边栏本身，点击空白处收起（桌面端侧边栏为常驻布局，不需要） */}
      {isSidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={toggleSidebar}
          aria-hidden="true"
        />
      )}
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={toggleSidebar}
        onOpen={openSidebar}
        refreshKey={sidebarRefreshKey}
      />
      <div aria-live="polite" role="status" className="sr-only">
        {srAnnouncement}
      </div>
      <div className="relative flex-1 flex flex-col overflow-hidden min-w-0">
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
                  ? 'border-[#4a3935] bg-[#2f2624] text-[#f6dfd8]'
                  : 'border-[#e8d5cf] bg-[#faf3f1] text-[#6d3224]'
                : isDark
                ? 'border-emerald-900/50 bg-emerald-950/50 text-emerald-300'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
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
                        className={`w-full max-w-[440px] rounded-2xl border px-5 py-5 space-y-3 text-center ${
                          isDark
                            ? 'bg-[#2f2624] border-[#4a3935]'
                            : 'bg-[#faf3f1] border-[#e8d5cf]'
                        }`}
                      >
                        <div className={`text-sm font-semibold ${isDark ? 'text-[#f6dfd8]' : 'text-[#4f261c]'}`}>
                          {t('loadHistoryFailed')}
                        </div>
                        <p className={`text-xs leading-5 ${classes.mutedText}`}>
                          {historyErr.suggestion || historyErr.title}
                        </p>
                        <div className="flex items-center justify-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={retryLoadMessages}
                            className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-medium transition-colors duration-150 ${classes.accentBtn} ${classes.focusRing}`}
                          >
                            <RefreshCw size={13} strokeWidth={1.6} />
                            <span>{t('retry')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate('/new')}
                            className={`inline-flex items-center gap-1.5 rounded-[10px] border px-3.5 py-2 text-xs font-medium transition-colors duration-150 ${classes.border} ${classes.text} ${classes.buttonHover} ${classes.focusRing}`}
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
                        isSubmitting={isSubmitting || (Boolean(sessionId) && !initialLoaded)}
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
                      {suggestions.length > 0 && (
                        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                          {suggestions.map((item) => (
                            <button
                              key={item.title}
                              type="button"
                              onClick={() => handlePromptClick(item)}
                              className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors duration-150 ease-out ${classes.hairline} ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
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
                                className={`h-1.5 w-1.5 rounded-full ${isDark ? 'bg-[#8ab4f8]' : 'bg-[#2659b8]'}`}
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
                                  isDark ? 'hover:text-[#f4f3ef]' : 'hover:text-[#181816]'
                                } ${classes.focusRing}`}
                              >
                                {t('configureModel')}
                              </button>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => handlePromptClick(DEMO_ERROR_PROMPT)}
                                className={`underline underline-offset-4 transition-colors duration-150 ${
                                  isDark ? 'hover:text-[#f4f3ef]' : 'hover:text-[#181816]'
                                } ${classes.focusRing}`}
                              >
                                {t('demoErrorLink')}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                      {sysPreviewOpen && Boolean(systemPrompt.trim()) && (
                        <div
                          className={`mt-3 w-full max-w-[520px] rounded-xl border px-4 py-3 text-left text-xs leading-6 ${classes.panel} ${classes.hairline} ${classes.mutedText}`}
                        >
                          <div className="whitespace-pre-wrap break-words">{systemPrompt.trim()}</div>
                          <div className="mt-2 flex justify-end">
                            <button
                              type="button"
                              onClick={() => setIsSystemPromptOpen(true)}
                              className={`underline underline-offset-4 transition-colors ${
                                isDark ? 'hover:text-[#f4f3ef]' : 'hover:text-[#181816]'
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
                {messages.map((message, index) => (
                  <ChatMessage
                    key={message.id}
                    messageId={message.id}
                    message={message.text}
                    reasoning={message.reasoning}
                    thinkingMs={message.thinkingMs}
                    model={message.model}
                    errorMessage={message.errorMessage}
                    isUser={message.isUser}
                    isError={message.isError}
                    isStreaming={isStreaming}
                    isTyping={!message.isUser && index === messages.length - 1 && isStreaming}
                    isLast={index === messages.length - 1}
                    canContinue={canContinue}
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
              className={`pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed backdrop-blur-[1px] ${
                isDark
                  ? 'border-[#8ab4f8] bg-[#8ab4f8]/10 text-[#8ab4f8]'
                  : 'border-[#2659b8] bg-[#2659b8]/10 text-[#2659b8]'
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
              isSubmitting={isSubmitting || (Boolean(sessionId) && !initialLoaded)}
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
          isWide={isArtifactWide}
          onToggleWide={() => setIsArtifactWide((w) => !w)}
        />
      )}
    </div>
  );
};

export default ChatInterface;
