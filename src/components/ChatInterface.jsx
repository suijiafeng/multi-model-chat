import { useCallback, useState, useLayoutEffect, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { message as antdMessage } from 'antd';
import { ChevronDown, Upload } from 'lucide-react';
import { useChat, toConversation } from '../hooks';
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
import { useTheme } from '../contexts/ThemeContext';
import { createSession, getSessionById, setSessionSystemPrompt } from '../store/db';
import { useLlmConfig, resolveCurrentModel, resolveProviderName } from '../store/llmConfig';
import { DEMO_PROMPTS } from '../constants/demoReplies';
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
  useLlmConfig();
  const currentModel = resolveCurrentModel();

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
  const handleSystemPromptChange = useCallback(
    (next) => {
      setSystemPrompt(next);
      if (sessionId) setSessionSystemPrompt(sessionId, next).catch(() => {});
    },
    [sessionId]
  );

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
    initialLoaded,
    canContinue,
    regenerate,
    editAndResend,
    continueGeneration,
    deleteMessage,
    autoFollowRef,
    contextStats,
  } = useChat(currentModel, sessionId, handleSessionTouched, systemPrompt);

  const { classes, isDark } = useTheme();
  const { t } = useLanguage();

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
          const session = await createSession('新对话', currentModel, systemPrompt);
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
      } catch {
        antdMessage.error(t('sendChatFailed'));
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
        return;
      }
      sendMessage(item?.prompt ?? item);
    },
    [isStreaming, sessionId, initialLoaded, sendMessage, setInput]
  );

  // 首屏加载完成（initialLoaded）之前不当作"空对话"处理，
  // 避免刷新会话页时欢迎页和居中输入框闪现后又跳回消息布局
  const showEmptyState =
    initialLoaded && !isLoadingMore && messages.length === 0 && !isStreaming;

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
    // 按当前宽度决定初始/resize 后的展开态：桌面端读取用户上次的收起偏好，
    // 移动端一律收起为抽屉。之前这里无条件按宽度回填 true，导致用户在桌面端
    // 手动收起侧边栏后，只要触发一次 resize（比如拖动窗口边缘）就会被强制重新展开
    const applyForWidth = (width) => {
      if (width >= 1024) {
        const collapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
        setIsSidebarOpen(!collapsed);
      } else {
        setIsSidebarOpen(false);
      }
    };
    applyForWidth(window.innerWidth);
    const handleResize = () => applyForWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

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

  const suggestions = resolveProviderName() === 'demo' ? DEMO_PROMPTS : getPromptTemplates(t);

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
        <ChatHeader toggleSidebar={toggleSidebar} />
        <div
          className="relative flex-1 min-h-0 flex flex-col overflow-hidden"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className="relative flex-1 min-h-0 flex flex-col">
            <div ref={scrollContainerRef} className="flex-1 min-h-0 overflow-y-auto px-4 md:px-8">
              <div className="max-w-[720px] mx-auto min-h-full pt-6 pb-6 flex flex-col">
                {/* 加载更多的哨兵元素：只在首屏加载完成后渲染 */}
                {initialLoaded && hasMore && <div ref={sentinelRef} className="h-px" />}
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
                      />
                      {suggestions.length > 0 && (
                        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 mt-5">
                          {suggestions.map((item) => (
                            <button
                              key={item.title}
                              type="button"
                              onClick={() => handlePromptClick(item)}
                              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors duration-150 ease-out ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                            >
                              <item.icon size={15} strokeWidth={1.6} className="shrink-0" />
                              <span className="truncate">{item.title}</span>
                            </button>
                          ))}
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
                    isUser={message.isUser}
                    isError={message.isError}
                    isStreaming={isStreaming}
                    isTyping={!message.isUser && index === messages.length - 1 && isStreaming}
                    isLast={index === messages.length - 1}
                    canContinue={canContinue}
                    images={message.images}
                    attachments={message.attachments}
                    usage={message.usage}
                    onRegenerate={regenerate}
                    onContinue={continueGeneration}
                    onEdit={editAndResend}
                    onDelete={deleteMessage}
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
            />
          )}
          <SystemPromptModal
            isOpen={isSystemPromptOpen}
            onClose={() => setIsSystemPromptOpen(false)}
            value={systemPrompt}
            onSave={handleSystemPromptChange}
          />
        </div>
      </div>
    </div>
  );
};

export default ChatInterface;
