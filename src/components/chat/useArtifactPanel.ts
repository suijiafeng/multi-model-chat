import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ARTIFACT_PANEL_MIN_WIDTH, extractArtifactsFromText } from '../../utils/artifacts';
import { readStorage, removeStorage, writeStorage } from '../../utils/storage';
import type { ArtifactItem, ChatMessage } from '../../types';

const ARTIFACT_WIDTH_STORAGE_KEY = 'artifact_panel_width';

const readSavedArtifactWidth = (): number | null => {
  const raw = readStorage(ARTIFACT_WIDTH_STORAGE_KEY);
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= ARTIFACT_PANEL_MIN_WIDTH ? parsed : null;
};

interface ReadingAnchor {
  sessionId: string | undefined;
  atBottom: boolean;
  row?: Element;
  gap?: number;
  progress?: number;
}

export interface UseArtifactPanelOptions {
  sessionId: string | undefined;
  messages: ChatMessage[];
  isStreaming: boolean;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
}

export const useArtifactPanel = ({
  sessionId,
  messages,
  isStreaming,
  scrollContainerRef,
}: UseArtifactPanelOptions) => {
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);
  const [manualArtifact, setManualArtifact] = useState<ArtifactItem | null>(null);
  const [isArtifactWide, setIsArtifactWide] = useState(false);
  const [artifactWidth, setArtifactWidthState] = useState<number | null>(readSavedArtifactWidth);
  const [panelFullscreen, setPanelFullscreen] = useState(false);

  const setArtifactWidth = useCallback((nextWidth: number, persist = true) => {
    const rounded = Math.round(nextWidth);
    setArtifactWidthState(rounded);
    setIsArtifactWide(false);
    if (persist) {
      writeStorage(ARTIFACT_WIDTH_STORAGE_KEY, String(rounded));
    }
  }, []);

  const resetArtifactWidth = useCallback(() => {
    setArtifactWidthState(null);
    setIsArtifactWide(false);
    removeStorage(ARTIFACT_WIDTH_STORAGE_KEY);
  }, []);
  const dismissedArtifactsRef = useRef(new Set<string>());
  const autoOpenedArtifactsRef = useRef(new Set<string>());
  const panelAnchorRef = useRef<ReadingAnchor | null>(null);
  const panelTriggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setActiveArtifactId(null);
    setManualArtifact(null);
    setIsArtifactWide(false);
    dismissedArtifactsRef.current.clear();
    autoOpenedArtifactsRef.current.clear();
  }, [sessionId]);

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

  const previewOpen = Boolean(activeArtifact);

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
  }, [scrollContainerRef, sessionId]);

  const openArtifact = useCallback(
    (artifact: ArtifactItem) => {
      if (!artifact?.id) return;
      if (!previewOpen) {
        panelTriggerRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
    const latest = conversationArtifacts.at(-1);
    if (latest) openArtifact(latest);
  }, [activeArtifact, conversationArtifacts, closeArtifactPanel, openArtifact]);

  useEffect(() => {
    if (!isStreaming) return;
    if (typeof window !== 'undefined' && window.innerWidth < 1024) return;
    const lastMsg = messages.at(-1);
    if (!lastMsg || lastMsg.isUser || !lastMsg.text) return;
    const newest = extractArtifactsFromText(lastMsg.text, lastMsg.id).filter((a) => a.collapsed);
    const target = newest.at(-1);
    if (!target) return;
    if (dismissedArtifactsRef.current.has(target.id) || autoOpenedArtifactsRef.current.has(target.id)) {
      return;
    }
    autoOpenedArtifactsRef.current.add(target.id);
    if (!previewOpen) rememberReadingPosition();
    setActiveArtifactId(target.id);
    setManualArtifact(target);
  }, [messages, isStreaming, previewOpen, rememberReadingPosition]);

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
  }, [previewOpen, isArtifactWide, scrollContainerRef, sessionId]);

  return {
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
  };
};
