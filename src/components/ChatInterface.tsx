import { useCallback, useState, useLayoutEffect, useEffect, useRef, useMemo, type FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowDown, ChevronDown, Upload, Wifi, WifiOff, RefreshCw, Plus, GitBranch, Settings } from 'lucide-react';
import {
  useChat,
  toConversation,
  useNetworkStatus,
  getMessageVersions,
  getActiveVersionIndex,
} from '../hooks';
import { useAvailableModels } from '../hooks/useAvailableModels';
import { captureChatTarget } from '../apis/chat';
import { classifyError } from '../utils/errorDisplay';
import { shouldDismissOnEscape } from '../utils/ime';
import { hasOpenTopLayer, isFinePointer } from '../utils/topLayer';
import { readStorage, writeStorage } from '../utils/storage';
import { estimateContentTokens } from '../utils/context';
import {
  readImageFile,
  readAttachmentFile,
  buildUserContent,
  isSupportedFile,
} from '../utils/attachments';
import { isLikelyVisionModel, isLikelyReasoningModel } from '../utils/modelCapabilities';
import { resolveSummaryTarget } from '../utils/summaryTarget';
import { isImageGenerationModel, resolveDialect, supportsReasoningEffort } from '../../shared/llmProtocol';
import { toast } from '../utils/toast';
import Sidebar from './Sidebar';
import ChatMessage from './ChatMessage';
import ChatHeader from './ChatHeader';
import ChatInput from './ChatInput';
import SystemPromptModal from './SystemPromptModal';
import SettingsModal from './SettingsModal';
import ArtifactPanel from './ArtifactPanel';
import ContextSummaryBar from './ContextSummaryBar';
import { Button, Dialog } from './ui';
import { useArtifactPanel } from './chat/useArtifactPanel';
import { useFileDrop } from './chat/useFileDrop';
import { useTheme } from '../contexts/ThemeContext';
import { createSession, setSessionSystemPrompt, updateSessionTitle } from '../store/db';
import { APP_NAME } from '../constants';
import {
  useLlmConfig,
  resolveCurrentModel,
  resolveProviderName,
  isServerAccountSession,
  saveConfig,
  setCurrentSelection,
} from '../store/llmConfig';
import { getPromptTemplates, type PromptTemplateItem } from '../constants/promptTemplates';
import { useLanguage } from '../hooks';
import type { SettingsPane } from './settings/SettingsNav';
import {
  getErrorMessage,
  type ConversationMessage,
  type FileAttachment,
  type ImageAttachment,
  type ReasoningEffort,
} from '../types';

const SIDEBAR_COLLAPSED_KEY = 'sidebar_collapsed';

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
  const providerName = resolveProviderName();
  const currentModel = resolveCurrentModel();
  const thinkEnabled = Boolean(llmConfig.think);
  const reasoningEffort = llmConfig.reasoningEffort || 'medium';
  const { customGroups, flatModels, activeProfileId, providerCount, loaded: modelsLoaded } = useAvailableModels({
    providerName,
    config: llmConfig,
    enabled: true,
  });

  const isImageGenActive = isImageGenerationModel(currentModel);
  const activeGroup = useMemo(
    () => customGroups?.find((g) => g.id === activeProfileId) || null,
    [customGroups, activeProfileId]
  );
  const activeDialect = useMemo(
    () =>
      resolveDialect({
        apiUrl: activeGroup?.apiUrl || llmConfig.apiUrl || '',
        provider: activeGroup?.provider || '',
        apiFormat: activeGroup?.apiFormat || '',
        model: currentModel,
        compat: activeGroup?.compat || {},
      }),
    [activeGroup, llmConfig.apiUrl, currentModel]
  );
  const showReasoningEffort = supportsReasoningEffort(activeDialect.thinkingFormat);

  const usableGroups = useMemo(
    () => (customGroups ? customGroups.filter((g) => !g.missingKey) : null),
    [customGroups]
  );

  const usableModelCount = useMemo(() => {
    if (usableGroups) {
      return usableGroups.reduce((sum, g) => sum + g.displayModels.length, 0);
    }
    return flatModels?.length || 0;
  }, [usableGroups, flatModels]);
  const hasUsableModel = usableModelCount > 0;
  const hasAlternativeModel = usableModelCount > 1;
  const showThinkToggle = useMemo(() => {
    if (!hasUsableModel || isImageGenActive) return false;
    if (activeDialect.thinkingFormat !== 'none') return true;
    if (activeGroup?.compat?.thinkingFormat === 'none') return false;
    if (activeDialect.id !== 'generic-openai') {
      return isLikelyReasoningModel(currentModel);
    }
    return true;
  }, [hasUsableModel, isImageGenActive, activeDialect, activeGroup, currentModel]);
  const needsModelSetup = modelsLoaded && !hasUsableModel;

  // 当服务端或自定义配置已加载，但本地缓存的模型名或服务商 ID 已不在可用列表时，自动对齐到激活服务商的首选模型
  useEffect(() => {
    if (!modelsLoaded || !usableGroups?.length) return;
    const activeId =
      providerName === 'backend' ? llmConfig.backendActiveProfileId : llmConfig.activeProfileId;
    const activeGroup = usableGroups.find((g) => g.id === activeId);
    if (activeGroup && activeGroup.displayModels.includes(currentModel)) return;
    const preferredGroup =
      activeGroup ||
      usableGroups.find((g) => g.displayModels.includes(currentModel)) ||
      usableGroups[0];
    const nextModel =
      preferredGroup.displayModels.includes(currentModel)
        ? currentModel
        : preferredGroup.model && preferredGroup.displayModels.includes(preferredGroup.model)
          ? preferredGroup.model
          : preferredGroup.displayModels[0];
    if (!nextModel) return;
    if (providerName === 'backend') {
      saveConfig({ backendActiveProfileId: preferredGroup.id, model: nextModel, currentModel: nextModel });
    } else {
      setCurrentSelection(preferredGroup.id, nextModel);
    }
  }, [modelsLoaded, usableGroups, currentModel, providerName, llmConfig.backendActiveProfileId, llmConfig.activeProfileId]);

  const handleToggleThink = useCallback(() => {
    saveConfig({ think: !llmConfig.think });
  }, [llmConfig.think]);

  const handleChangeReasoningEffort = useCallback((nextEffort: ReasoningEffort) => {
    saveConfig({ reasoningEffort: nextEffort });
  }, []);

  const handleToggleAutoCompress = useCallback(() => {
    saveConfig({ autoCompress: !llmConfig.autoCompress });
  }, [llmConfig.autoCompress]);

  const handleSessionTouched = useCallback(() => {
    setSidebarRefreshKey((k) => k + 1);
  }, []);

  const [isSystemPromptOpen, setIsSystemPromptOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialPane, setSettingsInitialPane] = useState<SettingsPane>('provider');
  const [pendingEdit, setPendingEdit] = useState<{
    messageId: string;
    newText: string;
    subsequentCount: number;
    messageIndex: number;
  } | null>(null);
  const [sysPreviewOpen, setSysPreviewOpen] = useState(false);
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);

  const openSettings = useCallback((pane: SettingsPane = 'provider') => {
    setSettingsInitialPane(pane);
    setIsSettingsOpen(true);
  }, []);

  const handleNewChat = useCallback(() => {
    if (!sessionId) {
      setComposerFocusSignal((n) => n + 1);
      return;
    }
    navigate('/new');
  }, [sessionId, navigate]);

  useEffect(() => {
    setSysPreviewOpen(false);
    if (!sessionId && isFinePointer()) {
      setComposerFocusSignal((n) => n + 1);
    }
  }, [sessionId]);

  const { classes, isDark } = useTheme();
  const { t } = useLanguage();

  const {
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

  const handleRenameCurrentSession = useCallback(
    async (nextTitle: string) => {
      if (!sessionId) return;
      const trimmed = nextTitle.trim();
      if (!trimmed || trimmed === sessionTitle.trim()) return;
      try {
        await updateSessionTitle(sessionId, trimmed);
        setSessionTitle(trimmed);
        handleSessionTouched();
      } catch (error: unknown) {
        console.error('Error renaming session:', error);
        toast.error(t('actionFailed', { msg: classifyError(error, t).title }));
      }
    },
    [sessionId, sessionTitle, setSessionTitle, handleSessionTouched, t]
  );

  useEffect(() => {
    const cleanTitle = sessionId ? sessionTitle.trim() : '';
    document.title = cleanTitle ? `${cleanTitle} · ${APP_NAME}` : APP_NAME;
    return () => {
      document.title = APP_NAME;
    };
  }, [sessionId, sessionTitle]);

  useEffect(() => {
    if (!isStreaming && !isCompressing) return undefined;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isStreaming, isCompressing]);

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
  const handleCompressContext = useCallback(
    (opts: { silent?: boolean; target?: ReturnType<typeof captureChatTarget> } = {}) => {
      const baseTarget = opts.target || captureChatTarget(currentModel);
      const resolved = resolveSummaryTarget({
        currentTarget: baseTarget,
        usableGroups,
        flatModels,
      });
      return compressContext({
        silent: opts.silent,
        target: resolved.target,
        useLocal: resolved.useLocal,
      });
    },
    [compressContext, currentModel, usableGroups, flatModels]
  );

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

  const handleRequestEdit = useCallback(
    (messageId: string, newText: string) => {
      const idx = messages.findIndex((m) => m.id === messageId);
      const subsequentCount = idx >= 0 ? messages.length - 1 - idx : 0;
      if (subsequentCount > 0) {
        setPendingEdit({ messageId, newText, subsequentCount, messageIndex: idx });
        return;
      }
      void editAndResend(messageId, newText);
    },
    [messages, editAndResend]
  );

  const handleConfirmReplaceEdit = useCallback(() => {
    if (!pendingEdit) return;
    const { messageId, newText } = pendingEdit;
    setPendingEdit(null);
    void editAndResend(messageId, newText);
  }, [pendingEdit, editAndResend]);

  const handleBranchInsteadOfEdit = useCallback(async () => {
    if (!pendingEdit) return;
    const { messageIndex, newText } = pendingEdit;
    setPendingEdit(null);
    if (messageIndex > 0) {
      const prevMsg = messages[messageIndex - 1];
      if (prevMsg) {
        const nextSession = await branchFromMessage(prevMsg.id);
        if (nextSession?.id) {
          toast.success(t('branchCreated'));
          setDraftForSession(nextSession.id, newText);
          navigate(`/c/${nextSession.id}`);
          setComposerFocusSignal((n) => n + 1);
        }
        return;
      }
    }
    setDraftForSession(undefined, newText);
    navigate('/new');
    setComposerFocusSignal((n) => n + 1);
  }, [pendingEdit, messages, branchFromMessage, navigate, setDraftForSession, t]);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const {
    activeArtifactId,
    conversationArtifacts,
    activeArtifact,
    previewOpen,
    isArtifactWide,
    setIsArtifactWide,
    artifactWidth,
    setArtifactWidth,
    resetArtifactWidth,
    panelFullscreen,
    setPanelFullscreen,
    rememberReadingPosition,
    openArtifact,
    closeArtifactPanel,
    toggleArtifactPanel,
  } = useArtifactPanel({ sessionId, messages, isStreaming, scrollContainerRef });

  const [pendingImages, setPendingImages] = useState<ImageAttachment[]>([]);
  const [pendingFiles, setPendingFiles] = useState<FileAttachment[]>([]);
  const pendingImagesRef = useRef<ImageAttachment[]>(pendingImages);
  const pendingFilesRef = useRef<FileAttachment[]>(pendingFiles);
  pendingImagesRef.current = pendingImages;
  pendingFilesRef.current = pendingFiles;
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const prevSessionIdRef = useRef<string | undefined>(sessionId);

  useEffect(() => {
    const prev = prevSessionIdRef.current;
    prevSessionIdRef.current = sessionId;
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
            const currentImgs = pendingImagesRef.current;
            if (currentImgs.some((existing) => existing.dataUrl === img.dataUrl)) {
              toast.info(t('fileDuplicateSkipped', { name: file.name }));
              continue;
            }
            if (currentImgs.length >= MAX_IMAGES) {
              toast.warning(t('maxImages', { n: MAX_IMAGES }));
              continue;
            }
            const nextImgs = [...currentImgs, img];
            pendingImagesRef.current = nextImgs;
            setPendingImages(nextImgs);
          } else {
            const currentFiles = pendingFilesRef.current;
            const kind = file.type === 'application/pdf' || /\.pdf$/i.test(file.name) ? 'pdf' : 'text';
            if (currentFiles.some((existing) => existing.name === file.name && existing.size === file.size && existing.kind === kind)) {
              toast.info(t('fileDuplicateSkipped', { name: file.name }));
              continue;
            }
            const att = await readAttachmentFile(file);
            const nextFiles = [...pendingFilesRef.current, att];
            pendingFilesRef.current = nextFiles;
            setPendingFiles(nextFiles);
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
      if (isSendingRef.current || isStreaming || isCompressing || isReadingFiles) return;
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

      if (!modelsLoaded) return;
      if (!hasUsableModel) {
        toast.warning(t('connectModelBeforeSend'));
        openSettings('provider');
        return;
      }

      if (!isServerAccountSession() && !globalThis.crypto?.subtle) {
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
        const baseHistory = isNewSession
          ? []
          : toConversation(messages, { stripImages: !isLikelyVisionModel(currentModel) });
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
          const result = await handleCompressContext({ silent: true, target });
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
      isReadingFiles,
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
      handleCompressContext,
      contextStats,
      modelsLoaded,
      hasUsableModel,
      openSettings,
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
      if (isSendingRef.current || isReadingFiles || (sessionId && !initialLoaded)) return;
      await sendMessage(input);
    },
    [input, isStreaming, isReadingFiles, sessionId, initialLoaded, sendMessage, cancelChatCompletion]
  );

  const handlePromptClick = useCallback(
    (item: PromptTemplateItem) => {
      if (isStreaming || isSendingRef.current || (sessionId && !initialLoaded)) return;
      const previous = getPromptTemplates(t).find(({ prompt }) => input.startsWith(prompt));
      setInput(item.prompt + input.slice(previous?.prompt.length ?? 0));
      setComposerFocusSignal((n) => n + 1);
    },
    [isStreaming, sessionId, initialLoaded, input, setInput, t]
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
      if (!sidebarAsDrawer) writeStorage(SIDEBAR_COLLAPSED_KEY, String(!open));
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
      setIsSidebarOpen(!drawer && readStorage(SIDEBAR_COLLAPSED_KEY) !== 'true');
    };
    applyLayout();
    desktop.addEventListener('change', applyLayout);
    threeColumns.addEventListener('change', applyLayout);
    return () => {
      desktop.removeEventListener('change', applyLayout);
      threeColumns.removeEventListener('change', applyLayout);
    };
  }, [previewOpen, isArtifactWide, setPanelFullscreen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o' && !e.isComposing) {
        e.preventDefault();
        navigate('/new');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ',' && !e.shiftKey && !e.altKey && !e.isComposing) {
        e.preventDefault();
        openSettings('provider');
        return;
      }
      if (
        shouldDismissOnEscape(e) &&
        isStreaming &&
        !drawerOpen &&
        !activeArtifact &&
        !isSystemPromptOpen &&
        !isSettingsOpen &&
        !pendingEdit &&
        !hasOpenTopLayer()
      ) {
        cancelChatCompletion();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleSidebar, navigate, openSettings, isStreaming, activeArtifact, drawerOpen, isSystemPromptOpen, isSettingsOpen, pendingEdit, cancelChatCompletion]);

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

  const {
    isDraggingFiles,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  } = useFileDrop({
    enabled: initialLoaded,
    sessionId,
    onDropFiles: (files) => {
      void addFiles(files);
    },
  });

  const suggestions = getPromptTemplates(t);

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
    const result = await handleCompressContext({ target });
    const compressed = 'next' in result ? result.next : undefined;
    if (!compressed || activeSessionIdRef.current !== expectedId) return;
    await regenerate({ target, compressionOverride: compressed });
  }, [handleCompressContext, regenerate, currentModel]);

  const compressedBoundaryIdx = useMemo(() => {
    if (!compressionState.contextSummary || !compressionState.compressedUntilId) return -1;
    return messages.findIndex((m) => m && m.id === compressionState.compressedUntilId);
  }, [messages, compressionState.contextSummary, compressionState.compressedUntilId]);

  if (!layoutReady) return null;

  return (
    <div className={`flex app-full-height ${classes.bg} ${classes.text} ${classes.themeTransition}`}>
      {drawerOpen && (
        <div
          className="fixed inset-0 z-[60] bg-[var(--dialog-backdrop)]"
          onClick={closeSidebar}
          aria-hidden="true"
        />
      )}
      <Sidebar
        isOpen={Boolean(isSidebarOpen)}
        asDrawer={sidebarAsDrawer}
        onClose={closeSidebar}
        onOpen={openSidebar}
        onNewChat={handleNewChat}
        onOpenSettings={() => openSettings('provider')}
        onSessionRenamed={(id, title) => {
          if (id === sessionId) setSessionTitle(title);
        }}
        providerCount={providerCount}
        needsModelSetup={needsModelSetup}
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
          onNewChat={handleNewChat}
          sessionTitle={sessionId ? sessionTitle : ''}
          onRenameSession={sessionId ? handleRenameCurrentSession : undefined}
          onOpenSettings={() => openSettings('provider')}
          artifactCount={conversationArtifacts.length}
          isArtifactPanelOpen={Boolean(activeArtifact)}
          onToggleArtifactPanel={toggleArtifactPanel}
        />
        {(!isOnline || justReconnected) && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center justify-center gap-2 border-b px-4 py-1.5 text-xs font-medium transition-colors duration-150 ${classes.hairline} ${classes.panel} ${
              !isOnline
                ? isDark
                  ? 'text-[#e2b969]'
                  : 'text-[#8a5b14]'
                : classes.mutedText
            }`}
          >
            {!isOnline ? (
              <WifiOff size={13} strokeWidth={1.7} className="shrink-0" />
            ) : (
              <Wifi size={13} strokeWidth={1.7} className="shrink-0" />
            )}
            <span>{!isOnline ? t('networkOfflineBanner') : t('networkRestoredBanner')}</span>
          </div>
        )}
        <main
          className="relative flex-1 min-h-0 flex flex-col overflow-hidden"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className={`relative flex-1 min-h-0 flex flex-col ${showEmptyState ? '' : 'chat-history'}`}>
            {!showEmptyState && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 z-10 h-5"
                style={{
                  background: 'linear-gradient(to bottom, var(--page-bg, #f7f5f0), transparent)',
                }}
              />
            )}
            <div ref={scrollContainerRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 md:px-8">
              <div className="max-w-[720px] mx-auto min-h-full pt-4 sm:pt-6 pb-8 flex flex-col">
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
                    <div
                      role="status"
                      aria-busy="true"
                      className="flex flex-1 flex-col gap-6 pt-4"
                    >
                      <div className="ml-auto h-11 w-2/3 max-w-[360px] rounded-[16px] rounded-br-[4px] opacity-60 bg-[var(--surface-subtle)]" />
                      <div className="space-y-2.5 max-w-[560px]">
                        <div className="h-4 w-3/4 rounded-[8px] opacity-55 bg-[var(--surface-subtle)]" />
                        <div className="h-4 w-full rounded-[8px] opacity-45 bg-[var(--surface-subtle)]" />
                        <div className="h-4 w-5/6 rounded-[8px] opacity-40 bg-[var(--surface-subtle)]" />
                      </div>
                      <span className="sr-only">{t('loadingHistory')}</span>
                    </div>
                  )
                )}
                {showEmptyState && (
                  <div className="flex flex-1 flex-col items-center justify-center pt-4 pb-12">
                    <div className="w-full max-w-[720px] flex flex-col items-center text-center">
                      <h1 className="font-editorial-serif text-2xl sm:text-3xl mb-6 select-none">
                        {t('welcome')}
                      </h1>
                      {modelsLoaded && !hasUsableModel && (
                        <div
                          className={`mb-4 flex w-full items-center justify-between gap-3 rounded-[10px] px-3.5 py-2.5 text-left ${classes.panel}`}
                        >
                          <span className={`text-sm font-medium ${classes.text}`}>
                            {t('connectModelBannerTitle')}
                          </span>
                          <Button
                            variant="primary"
                            size="sm"
                            icon={<Settings size={14} strokeWidth={1.6} />}
                            onClick={() => openSettings('provider')}
                          >
                            {t('connectModelCta')}
                          </Button>
                        </div>
                      )}
                      <ChatInput
                        embedded
                        input={input}
                        setInput={setInput}
                        handleSubmit={(e) => void handleSubmit(e)}
                        isStreaming={isStreaming}
                        isSubmitting={isSubmitting || isCompressing || !modelsLoaded}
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
                        nonReasoningThinkHint={Boolean(currentModel) && !isLikelyReasoningModel(currentModel)}
                        showReasoningEffort={showReasoningEffort}
                        reasoningEffort={reasoningEffort}
                        onToggleThink={showThinkToggle ? handleToggleThink : undefined}
                        onChangeReasoningEffort={handleChangeReasoningEffort}
                        onOpenContextSettings={() => openSettings('generation')}
                        focusSignal={composerFocusSignal}
                      />
                      <div className="mt-4 grid w-full max-w-[360px] grid-cols-2 gap-2 sm:flex sm:max-w-none sm:flex-wrap sm:justify-center">
                        {suggestions.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handlePromptClick(item)}
                            className={`inline-flex min-h-10 sm:min-h-8 min-w-0 items-center justify-center gap-1.5 rounded-full border px-2.5 sm:px-3 py-1 text-xs transition-colors duration-150 ease-out ${classes.hairline} ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
                          >
                            <item.icon size={13} strokeWidth={1.6} className="shrink-0" />
                            <span className="truncate">{item.title}</span>
                          </button>
                        ))}
                      </div>
                      {Boolean(systemPrompt.trim()) && (
                        <div className={`mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs ${classes.tertiaryText}`}>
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
                              className={`underline underline-offset-4 transition-colors ${classes.hoverText} ${classes.focusRing}`}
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
                    onCompressMore={() => void handleCompressContext()}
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
                      interrupted={Boolean(message.interrupted)}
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
                      onEdit={handleRequestEdit}
                      onDelete={(id) => void deleteMessage(id)}
                      onOpenSettings={() => openSettings('provider')}
                      onNewChat={handleNewChat}
                      hasAlternativeModel={hasAlternativeModel}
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
                        onCompressMore={() => void handleCompressContext()}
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
              <div className="chat-scroll-bottom pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-4">
                <button
                  type="button"
                  onClick={scrollToBottom}
                  aria-label={t('scrollToBottom')}
                  title={t('scrollToBottom')}
                  className={`pointer-events-auto inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-full border transition-all duration-150 active:scale-95 ${classes.elevated} ${classes.border} ${classes.text} ${classes.buttonHover} ${classes.focusRing} ${
                    isDark
                      ? 'shadow-[0_4px_14px_rgba(0,0,0,0.45)]'
                      : 'shadow-[0_3px_12px_rgba(31,29,26,0.12)]'
                  }`}
                >
                  <ArrowDown size={16} strokeWidth={1.8} />
                </button>
              </div>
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
              isSubmitting={isSubmitting || isCompressing || !modelsLoaded}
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
              onCompressContext={() => void handleCompressContext()}
              autoCompress={Boolean(llmConfig.autoCompress)}
              onToggleAutoCompress={handleToggleAutoCompress}
              showSystemPrompt={true}
              hasSystemPrompt={Boolean(systemPrompt)}
              onOpenSystemPrompt={() => setIsSystemPromptOpen(true)}
              thinkEnabled={thinkEnabled}
              nonReasoningThinkHint={Boolean(currentModel) && !isLikelyReasoningModel(currentModel)}
              showReasoningEffort={showReasoningEffort}
              reasoningEffort={reasoningEffort}
              onToggleThink={showThinkToggle ? handleToggleThink : undefined}
              onChangeReasoningEffort={handleChangeReasoningEffort}
              onOpenContextSettings={() => openSettings('generation')}
              focusSignal={composerFocusSignal}
            />
          )}
          <SystemPromptModal
            isOpen={isSystemPromptOpen}
            onClose={() => setIsSystemPromptOpen(false)}
            value={systemPrompt}
            onSave={handleSystemPromptChange}
          />
          <SettingsModal
            isOpen={isSettingsOpen}
            initialPane={settingsInitialPane}
            onClose={() => setIsSettingsOpen(false)}
          />
          <Dialog
            open={Boolean(pendingEdit)}
            onClose={() => setPendingEdit(null)}
            title={t('editMidThreadTitle')}
            widthClass="max-w-[440px]"
            lightDismiss={false}
            compact
            showCloseButton={false}
            footer={
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button onClick={() => setPendingEdit(null)}>{t('cancel')}</Button>
                <Button
                  icon={<GitBranch size={14} strokeWidth={1.6} />}
                  onClick={() => void handleBranchInsteadOfEdit()}
                >
                  {t('editBranchInstead')}
                </Button>
                <Button variant="danger" onClick={handleConfirmReplaceEdit}>
                  {t('editReplaceConfirm')}
                </Button>
              </div>
            }
          >
            <p className={`py-2 text-sm leading-6 text-pretty ${classes.mutedText}`}>
              {t('editMidThreadContent', { count: pendingEdit?.subsequentCount ?? 0 })}
            </p>
          </Dialog>
        </main>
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
          isWide={isArtifactWide || artifactWidth != null}
          onToggleWide={() => {
            rememberReadingPosition();
            if (artifactWidth != null || isArtifactWide) {
              resetArtifactWidth();
            } else {
              setIsArtifactWide(true);
            }
          }}
          customWidth={artifactWidth}
          onResizeWidth={setArtifactWidth}
          onResetWidth={() => {
            rememberReadingPosition();
            resetArtifactWidth();
          }}
        />
      )}
    </div>
  );
};

export default ChatInterface;
