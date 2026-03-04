import { useCallback, useState, useLayoutEffect, useEffect, useRef, useMemo, type DragEvent, type FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ChevronDown, Upload, Wifi, WifiOff, RefreshCw, Plus, Loader2 } from 'lucide-react';
import {
  useChat,
  toConversation,
  useNetworkStatus,
  getMessageVersions,
  getActiveVersionIndex,
} from '../hooks';
import { captureChatTarget } from '../apis/chat';
import { classifyError } from '../utils/errorDisplay';
import { shouldDismissOnEscape } from '../utils/ime';
import { hasOpenAutoPopover } from '../utils/topLayer';
import { extractArtifactsFromText } from '../utils/artifacts';
import { estimateContentTokens } from '../utils/context';
import {
  readImageFile,
  readAttachmentFile,
  buildUserContent,
  isSupportedFile,
} from '../utils/attachments';
import { isLikelyVisionModel } from '../utils/modelCapabilities';
import { toast } from '../utils/toast';
import Sidebar from './Sidebar';
import ChatMessage from './ChatMessage';
import ChatHeader from './ChatHeader';
import ChatInput from './ChatInput';
import SystemPromptModal from './SystemPromptModal';
import SettingsModal from './SettingsModal';
import ArtifactPanel from './ArtifactPanel';
import ContextSummaryBar from './ContextSummaryBar';
import { useTheme } from '../contexts/ThemeContext';
import { createSession, setSessionSystemPrompt } from '../store/db';
import {
  useLlmConfig,
  resolveCurrentModel,
  resolveProviderName,
  saveConfig,
} from '../store/llmConfig';
import { getDemoPrompts, type DemoPromptItem } from '../constants/demoReplies';
import { getPromptTemplates } from '../constants/promptTemplates';
import { useLanguage } from '../hooks';
import {
  getErrorMessage,
  type ArtifactItem,
  type ConversationMessage,
  type FileAttachment,
  type ImageAttachment,
  type ReasoningEffort,
} from '../types';

const SIDEBAR_COLLAPSED_KEY = 'sidebar_collapsed';

interface ReadingAnchor {
  sessionId: string | undefined;
  atBottom: boolean;
  row?: Element;
  gap?: number;
  progress?: number;
}

const ChatInterface = () => {
  const { chatId } = useParams();
  const navigate = useNavigate();
  const sessionId = chatId || undefined;
  const activeSessionIdRef = useRef<string | undefined>(sessionId);
  useLayoutEffect(() => {
    activeSessionIdRef.current = sessionId;
    return () => {
      activeSessionIdRef.current = undefined;
    };
  }, [sessionId]);
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);

  const llmConfig = useLlmConfig();
  const currentModel = resolveCurrentModel();
  const thinkEnabled = Boolean(llmConfig.think);
  const reasoningEffort = llmConfig.reasoningEffort || 'medium';

  const handleToggleThink = useCallback(() => {
    saveConfig({ think: !llmConfig.think });
  }, [llmConfig.think]);

  const handleChangeReasoningEffort = useCallback((nextEffort: ReasoningEffort) => {
    saveConfig({ reasoningEffort: nextEffort });
  }, []);

  const handleSessionTouched = useCallback(() => {
    setSidebarRefreshKey((k) => k + 1);
  }, []);

  const [isSystemPromptOpen, setIsSystemPromptOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [sysPreviewOpen, setSysPreviewOpen] = useState(false);
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);
  const [manualArtifact, setManualArtifact] = useState<ArtifactItem | null>(null);
  const [isArtifactWide, setIsArtifactWide] = useState(false);
  const dismissedArtifactsRef = useRef(new Set<string>());
  const autoOpenedArtifactsRef = useRef(new Set<string>());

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
    (next: string) => {
      setSystemPrompt(next);
      if (!next.trim()) setSysPreviewOpen(false);
      if (sessionId) {
        setSessionSystemPrompt(sessionId, next).catch((error: unknown) => {
          console.error('Error saving system prompt:', error);
          toast.warning(t('systemPromptSaveFailed'));
        });
      }
    },
    [sessionId, t, setSystemPrompt]
  );

  const { isOnline, justReconnected } = useNetworkStatus();

  const handleUpdateSummaryText = (editedText: string) => compressContext({ editedText });
  const handleClearSummary = () => compressContext({ editedText: '' });

  const handleBranchFromMessage = useCallback(
    async (messageId: string) => {
      const nextSession = await branchFromMessage(messageId);
      if (nextSession?.id) {
        toast.success(t('branchCreated'));
        navigate(`/c/${nextSession.id}`);
      }
    },
    [branchFromMessage, navigate, t]
  );

  const conversationArtifacts = useMemo<ArtifactItem[]>(() => {
    const list: ArtifactItem[] = [];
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

  const activeArtifact = useMemo<ArtifactItem | null>(() => {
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

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const panelAnchorRef = useRef<ReadingAnchor | null>(null);
  const panelTriggerRef = useRef<HTMLElement | null>(null);
  const previewOpen = Boolean(activeArtifact);
  const [panelFullscreen, setPanelFullscreen] = useState(false);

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
      const gap = Math.max(0, rect.top - top);
      const progress = Math.max(0, top - rect.top) / rect.height;
      panelAnchorRef.current = { sessionId, atBottom: false, row, gap, progress };
      break;
    }
  }, [sessionId]);

  const openArtifact = useCallback(
    (artifact: ArtifactItem) => {
      if (!artifact?.id) return;
      if (!previewOpen) {
        panelTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        rememberReadingPosition();
      }
      dismissedArtifactsRef.current.delete(artifact.id);
      setManualArtifact(artifact);
      setActiveArtifactId(artifact.id);
    },
    [previewOpen, rememberReadingPosition]
  );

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

  const [pendingImages, setPendingImages] = useState<ImageAttachment[]>([]);
  const [pendingFiles, setPendingFiles] = useState<FileAttachment[]>([]);
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);
  const prevSessionIdRef = useRef<string | undefined>(sessionId);

  useEffect(() => {
    const prev = prevSessionIdRef.current;
    prevSessionIdRef.current = sessionId;
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    if (prev !== sessionId && (prev !== undefined || !sessionId)) {
      setPendingImages([]);
      setPendingFiles([]);
    }
  }, [sessionId]);

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const MAX_IMAGES = 6;
      const MAX_FILE_SIZE = 20 * 1024 * 1024;
      const files = Array.from(fileList || []);
      if (!files.length) return;
      setIsReadingFiles(true);
      try {
        for (const file of files) {
          if (!isSupportedFile(file)) {
            toast.warning(t('fileUnsupported', { name: file.name }));
            continue;
          }
          if (file.size > MAX_FILE_SIZE) {
            toast.warning(t('fileTooLarge', { name: file.name }));
            continue;
          }
          if (file.type.startsWith('image/')) {
            const img = await readImageFile(file);
            setPendingImages((prev) => {
              if (prev.length >= MAX_IMAGES) {
                toast.warning(t('maxImages', { n: MAX_IMAGES }));
                return prev;
              }
              return [...prev, img];
            });
          } else {
            const att = await readAttachmentFile(file);
            setPendingFiles((prev) => [...prev, att]);
          }
        }
      } catch (error: unknown) {
        toast.error(t('fileParseError', { msg: getErrorMessage(error) }));
      } finally {
        setIsReadingFiles(false);
      }
    },
    [t]
  );

  const removePendingImage = useCallback(
    (index: number) => setPendingImages((prev) => prev.filter((_, i) => i !== index)),
    []
  );
  const removePendingFile = useCallback(
    (index: number) => setPendingFiles((prev) => prev.filter((_, i) => i !== index)),
    []
  );

  const isSendingRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const sendMessage = useCallback(
    async (text: string) => {
      if (isSendingRef.current || isStreaming || isCompressing) return;
      if (sessionId && !initialLoaded) return;

      const hasAttachments = pendingImages.length > 0 || pendingFiles.length > 0;
      if (!text.trim() && !hasAttachments) return;

      const MAX_INPUT_CHARS = 60000;
      if (text.length > MAX_INPUT_CHARS) {
        toast.warning(
          t('msgTooLong', {
            len: text.length.toLocaleString(),
            max: MAX_INPUT_CHARS.toLocaleString(),
          })
        );
        return;
      }

      if (!globalThis.crypto?.subtle) {
        toast.error(t('secureChatRequired'));
        return;
      }

      isSendingRef.current = true;
      setIsSubmitting(true);
      try {
        const target = captureChatTarget(currentModel);
        let activeSessionId = sessionId;
        let isNewSession = false;
        if (!activeSessionId) {
          const session = await createSession(t('newChatTitle'), currentModel, systemPrompt);
          if (activeSessionIdRef.current !== sessionId) return;
          activeSessionId = session.id;
          isNewSession = true;
          navigate(`/c/${activeSessionId}`, { replace: true });
          setSidebarRefreshKey((k) => k + 1);
        }

        const imagesToSend = pendingImages;
        const filesToSend = pendingFiles;
        const baseHistory = isNewSession ? [] : toConversation(messages);
        const conversation: ConversationMessage[] = [
          ...baseHistory,
          { role: 'user', content: buildUserContent(text, imagesToSend, filesToSend) },
        ];

        let compressionOverride = null;
        const outgoing = conversation.at(-1);
        const projectedTokens =
          (contextStats?.keptTokens || 0) + (outgoing ? estimateContentTokens(outgoing.content) : 0);
        const budget = contextStats?.budget || llmConfig.contextTokens || 8000;
        if (
          !isNewSession &&
          llmConfig.autoCompress &&
          canCompress &&
          !contextStats?.boundaryMissing &&
          projectedTokens >= budget * (llmConfig.compressThreshold || 0.8)
        ) {
          const result = await compressContext({ silent: true, target });
          if ('cancelled' in result && result.cancelled) return;
          if (activeSessionIdRef.current !== activeSessionId) return;
          compressionOverride = 'next' in result ? result.next ?? null : null;
        }

        autoFollowRef.current = true;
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
      } catch (error: unknown) {
        console.error('Error sending message:', error);
        toast.error(classifyError(error, t).title || t('sendChatFailed'));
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
    async (e: FormEvent | React.KeyboardEvent) => {
      e.preventDefault();
      if (isStreaming) {
        cancelChatCompletion();
        return;
      }
      if (isSendingRef.current || (sessionId && !initialLoaded)) return;
      await sendMessage(input);
    },
    [input, isStreaming, sessionId, initialLoaded, sendMessage, cancelChatCompletion]
  );

  const handlePromptClick = useCallback(
    (item: DemoPromptItem) => {
      if (isStreaming || isSendingRef.current || (sessionId && !initialLoaded)) return;
      if (item.prefill) {
        const previous = getPromptTemplates(t).find(({ prompt }) => input.startsWith(prompt));
        setInput(item.prompt + input.slice(previous?.prompt.length ?? 0));
        setComposerFocusSignal((n) => n + 1);
        return;
      }
      void sendMessage(item.prompt);
    },
    [isStreaming, sessionId, initialLoaded, sendMessage, input, setInput, t]
  );

  const historyError = sessionId && loadError ? classifyError(loadError, t) : null;
  const showEmptyState =
    initialLoaded && !isLoadingMore && messages.length === 0 && !isStreaming;

  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean | null>(null);
  const [sidebarAsDrawer, setSidebarAsDrawer] = useState(false);
  const drawerOpen = Boolean(sidebarAsDrawer && isSidebarOpen);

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

  const setSidebarVisible = useCallback(
    (open: boolean) => {
      setIsSidebarOpen(open);
      if (!sidebarAsDrawer) localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(!open));
    },
    [sidebarAsDrawer]
  );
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
        container.scrollTop += offset + rect.height * (anchor.progress ?? 0) - (anchor.gap ?? 0);
      }
    };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [previewOpen, isArtifactWide, sessionId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if (
        shouldDismissOnEscape(e) &&
        isStreaming &&
        !drawerOpen &&
        !activeArtifact &&
        !isSystemPromptOpen &&
        !isSettingsOpen &&
        !hasOpenAutoPopover() &&
        !document.querySelector('dialog[open]')
      ) {
        cancelChatCompletion();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleSidebar, isStreaming, activeArtifact, drawerOpen, isSystemPromptOpen, isSettingsOpen, cancelChatCompletion]);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const prevScrollHeightRef = useRef(0);
  const prevScrollTopRef = useRef(0);
  const shouldAdjustScrollRef = useRef(false);
  const initialScrollDoneForRef = useRef<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  useEffect(() => {
    initialScrollDoneForRef.current = null;
    setShowScrollToBottom(false);
  }, [sessionId]);

  const handleLoadMore = useCallback(async () => {
    const container = scrollContainerRef.current;
    if (container) {
      prevScrollHeightRef.current = container.scrollHeight;
      prevScrollTopRef.current = container.scrollTop;
    }
    shouldAdjustScrollRef.current = true;
    const loadedCount = await loadMoreMessages();
    if (!loadedCount) {
      shouldAdjustScrollRef.current = false;
    }
  }, [loadMoreMessages]);

  useEffect(() => {
    if (!hasMore || isLoadingMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void handleLoadMore();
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

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (container && shouldAdjustScrollRef.current) {
      shouldAdjustScrollRef.current = false;
      const newScrollHeight = container.scrollHeight;
      const heightDifference = newScrollHeight - prevScrollHeightRef.current;
      container.scrollTop = prevScrollTopRef.current + heightDifference;
    }
  }, [messages]);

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
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const distanceToBottom = () =>
      container.scrollHeight - container.scrollTop - container.clientHeight;

    const onWheel = (e: WheelEvent) => {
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

  const hasDragFiles = (e: DragEvent<HTMLDivElement>) => Array.from(e.dataTransfer?.types || []).includes('Files');

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(e)) return;
    e.preventDefault();
    if (!initialLoaded) return;
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = initialLoaded ? 'copy' : 'none';
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    if (initialLoaded && e.dataTransfer?.files?.length) {
      void addFiles(e.dataTransfer.files);
    }
  };

  const providerMode = resolveProviderName();
  const isDemo = providerMode === 'demo';
  const suggestions = isDemo ? getDemoPrompts(t) : getPromptTemplates(t);
  const showSuggestions = !isDemo || (!input && !pendingImages.length && !pendingFiles.length && !isReadingFiles);

  const hasMultipleModels = useMemo(() => {
    const models = new Set<string>();
    for (const m of messages) {
      if (m && !m.isUser && m.model) models.add(m.model);
      if (models.size > 1) return true;
    }
    return false;
  }, [messages]);

  const handleCompressAndRetry = useCallback(async () => {
    const expectedId = activeSessionIdRef.current;
    const target = captureChatTarget(currentModel);
    const result = await compressContext({ target });
    const compressed = 'next' in result ? result.next : undefined;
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
        isOpen={Boolean(isSidebarOpen)}
        asDrawer={sidebarAsDrawer}
        onClose={closeSidebar}
        onOpen={openSidebar}
        refreshKey={sidebarRefreshKey}
      />
      <div aria-live="polite" role="status" className="sr-only">
        {srAnnouncement}
      </div>
      <div
        {...(drawerOpen || (previewOpen && panelFullscreen) ? ({ inert: '' } as Record<string, string>) : {})}
        className="relative flex-1 flex flex-col overflow-hidden min-w-0"
      >
        <ChatHeader
          toggleSidebar={toggleSidebar}
          isSidebarOpen={Boolean(isSidebarOpen)}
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
          <div className={`relative flex-1 min-h-0 flex flex-col ${showEmptyState ? '' : 'chat-history'}`}>
            <div ref={scrollContainerRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 md:px-8">
              <div className="max-w-[720px] mx-auto min-h-full pt-6 pb-8 flex flex-col">
                {initialLoaded && hasMore && <div ref={sentinelRef} className="h-px" />}
                {historyError ? (
                  <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-4 pb-12 text-center">
                    <h1 className="font-editorial-serif text-2xl">{t('loadHistoryFailed')}</h1>
                    {['offline', 'storage'].includes(historyError.category) && (
                      <p className={`max-w-sm text-sm leading-6 text-pretty ${classes.mutedText}`}>{historyError.suggestion}</p>
                    )}
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={retryLoadMessages}
                        className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors ${classes.accentBtn} ${classes.focusRing}`}
                      >
                        <RefreshCw size={15} strokeWidth={1.6} />
                        {t('retry')}
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('/new')}
                        className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors ${classes.border} ${classes.buttonHover} ${classes.focusRing}`}
                      >
                        <Plus size={16} strokeWidth={1.6} />
                        {t('newChat')}
                      </button>
                    </div>
                  </div>
                ) : (
                  !initialLoaded && (
                    <div role="status" className={`flex flex-1 items-center justify-center ${classes.mutedText}`}>
                      <Loader2 size={20} strokeWidth={1.6} className="animate-spin" />
                      <span className="sr-only">{t('loadingHistory')}</span>
                    </div>
                  )
                )}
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
                        handleSubmit={(e) => void handleSubmit(e)}
                        isStreaming={isStreaming}
                        isSubmitting={isSubmitting || isCompressing}
                        pendingImages={pendingImages}
                        pendingFiles={pendingFiles}
                        onAddFiles={(files) => void addFiles(files)}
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
                          {Boolean(systemPrompt.trim()) && isDemo && <span aria-hidden="true">·</span>}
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
                    onCompressMore={() => void compressContext()}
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
                      onCompressAndRetry={() => void handleCompressAndRetry()}
                      images={message.images}
                      attachments={message.attachments}
                      usage={message.usage}
                      versionCount={message.isUser ? 1 : getMessageVersions(message).length}
                      activeVersionIndex={message.isUser ? 0 : getActiveVersionIndex(message)}
                      onSelectVersion={(id, idx) => void switchVersion(id, idx)}
                      onBranch={(id) => void handleBranchFromMessage(id)}
                      onRegenerate={(opts) => void regenerate(opts)}
                      onContinue={() => void continueGeneration()}
                      onEdit={(id, text) => void editAndResend(id, text)}
                      onDelete={(id) => void deleteMessage(id)}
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
                        onCompressMore={() => void compressContext()}
                        onUpdateSummary={handleUpdateSummaryText}
                        onClearSummary={handleClearSummary}
                      />
                    )}
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>
            </div>
            {initialLoaded && showScrollToBottom && !showEmptyState && (
              <button
                type="button"
                onClick={scrollToBottom}
                aria-label={t('scrollToBottom')}
                title={t('scrollToBottom')}
                className={`chat-scroll-bottom absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border transition-all duration-150 active:scale-95 ${classes.elevated} ${classes.border} ${classes.buttonText} ${classes.buttonHover} ${classes.focusRing} ${
                  isDark
                    ? 'shadow-[0_4px_12px_rgba(0,0,0,0.4)]'
                    : 'shadow-[0_2px_8px_rgba(24,24,22,0.10)]'
                }`}
              >
                <ChevronDown size={15} strokeWidth={1.6} />
              </button>
            )}
          </div>
          {initialLoaded && isDraggingFiles && (
            <div
              className={`pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-2 rounded-[14px] border-2 border-dashed border-current ${classes.accentText} ${
                isDark ? 'bg-[#191816]/[.88]' : 'bg-[#f7f5f0]/[.88]'
              }`}
            >
              <Upload size={26} strokeWidth={1.6} />
              <span className="text-sm font-medium">{t('dropFilesHere')}</span>
            </div>
          )}
          {initialLoaded && !showEmptyState && (
            <ChatInput
              input={input}
              setInput={setInput}
              handleSubmit={(e) => void handleSubmit(e)}
              isStreaming={isStreaming}
              isSubmitting={isSubmitting || isCompressing}
              pendingImages={pendingImages}
              pendingFiles={pendingFiles}
              onAddFiles={(files) => void addFiles(files)}
              onRemoveImage={removePendingImage}
              onRemoveFile={removePendingFile}
              isReadingFiles={isReadingFiles}
              visionWarning={pendingImages.length > 0 && !isLikelyVisionModel(currentModel)}
              contextStats={contextStats}
              canCompress={canCompress && !contextStats?.boundaryMissing}
              isCompressing={isCompressing}
              onCompressContext={() => void compressContext()}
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
