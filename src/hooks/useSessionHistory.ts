import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject } from 'react';
import { getSessionById, loadMessagesBySessionPaged } from '../store/db';
import { toast } from '../utils/toast';
import i18n from '../locales/i18n';
import type { ChatMessage, CompressionState } from '../types';
import { EMPTY_COMPRESSION, readSummary } from './sessionSummary';
import { isStaleSessionRequest, type MessagesAction } from './chatReducer';

export interface UseSessionHistoryOptions {
  sessionId: string | undefined;
  messagesLength: number;
  sessionIdRef: MutableRefObject<string | undefined>;
  loadVersionRef: MutableRefObject<number>;
  skipNextLoadRef: MutableRefObject<string | null>;
  unsavedIdsRef: MutableRefObject<Set<string>>;
  replyWritesRef: MutableRefObject<Map<string, Promise<boolean>>>;
  applySummary: (next: CompressionState) => void;
  setSystemPrompt: (value: string) => void;
  setCanContinue: (value: boolean) => void;
  dispatchMessages: Dispatch<MessagesAction>;
}

export const useSessionHistory = ({
  sessionId,
  messagesLength,
  sessionIdRef,
  loadVersionRef,
  skipNextLoadRef,
  unsavedIdsRef,
  replyWritesRef,
  applySummary,
  setSystemPrompt,
  setCanContinue,
  dispatchMessages,
}: UseSessionHistoryOptions) => {
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [initialLoaded, setInitialLoaded] = useState(!sessionId);
  const loadingMoreRef = useRef(false);

  const retryLoadMessages = useCallback(() => {
    setReloadSeq((n) => n + 1);
  }, []);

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
        let history: ChatMessage[] = firstPage;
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
  }, [
    sessionId,
    reloadSeq,
    applySummary,
    dispatchMessages,
    replyWritesRef,
    sessionIdRef,
    loadVersionRef,
    setCanContinue,
    setSystemPrompt,
    skipNextLoadRef,
    unsavedIdsRef,
  ]);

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
        messagesLength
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
      if (loadVersionRef.current === version && sessionIdRef.current === targetSessionId) {
        loadingMoreRef.current = false;
        setIsLoadingMore(false);
      }
    }
  }, [sessionId, isLoadingMore, hasMore, messagesLength, dispatchMessages, sessionIdRef, loadVersionRef]);

  return {
    hasMore,
    isLoadingMore,
    loadError,
    initialLoaded,
    loadMoreMessages,
    retryLoadMessages,
  };
};
