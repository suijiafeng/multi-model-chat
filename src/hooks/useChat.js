import { useState, useEffect, useRef, useCallback, useReducer } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { buildDemoReply } from '../constants/demoReplies';
import {
  saveMessageToDB,
  loadMessagesBySession,
  clearSessionMessages,
  updateSessionTitle,
  touchSession,
} from '../store/db';

const messagesReducer = (state, action) => {
  switch (action.type) {
    case 'SET_MESSAGES':
      return action.payload;
    case 'ADD_MESSAGE':
      return [...state, action.payload];
    case 'UPDATE_MESSAGE':
      return state.map((msg) =>
        msg.id === action.id ? { ...msg, text: msg.text + action.payload } : msg
      );
    case 'CLEAR_HISTORY':
      return [];
    default:
      return state;
  }
};

const sleepWithAbort = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });

export const useChat = (sessionId) => {
  const [messages, dispatchMessages] = useReducer(messagesReducer, []);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);

  const abortRef = useRef(null);
  const messagesEndRef = useRef(null);
  const sessionIdRef = useRef(sessionId);
  const skipNextLoadRef = useRef(false);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) {
      dispatchMessages({ type: 'CLEAR_HISTORY' });
      return;
    }
    if (skipNextLoadRef.current) {
      skipNextLoadRef.current = false;
      return;
    }
    let cancelled = false;
    loadMessagesBySession(sessionId).then((history) => {
      if (!cancelled) {
        dispatchMessages({ type: 'SET_MESSAGES', payload: history });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const cancelChatCompletion = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
  }, []);

  const handleChatCompletion = useCallback(async (text, conversation, directSessionId) => {
    if (directSessionId) {
      skipNextLoadRef.current = true;
      sessionIdRef.current = directSessionId;
    }
    const activeSessionId = directSessionId || sessionIdRef.current;
    if (!activeSessionId) return;

    const userMessage = { id: uuidv4(), text, isUser: true };
    const aiMessage = { id: uuidv4(), text: '', isUser: false };

    dispatchMessages({ type: 'ADD_MESSAGE', payload: userMessage });
    dispatchMessages({ type: 'ADD_MESSAGE', payload: aiMessage });
    await saveMessageToDB(userMessage, activeSessionId);

    setInput('');
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let aiText = '';

    const reply = buildDemoReply(conversation);
    for (const ch of reply) {
      if (controller.signal.aborted) break;
      await sleepWithAbort(22, controller.signal);
      if (controller.signal.aborted) break;
      aiText += ch;
      dispatchMessages({ type: 'UPDATE_MESSAGE', id: aiMessage.id, payload: ch });
    }

    if (aiText) {
      await saveMessageToDB({ ...aiMessage, text: aiText }, activeSessionId);
      await touchSession(activeSessionId);
    }

    if (conversation.length === 1) {
      await updateSessionTitle(activeSessionId, text.trim().slice(0, 20));
    }

    if (abortRef.current === controller) {
      abortRef.current = null;
      setIsStreaming(false);
    }
  }, []);

  const clearHistory = useCallback(async () => {
    if (!sessionId) return;
    await clearSessionMessages(sessionId);
    dispatchMessages({ type: 'CLEAR_HISTORY' });
  }, [sessionId]);

  return {
    messages,
    input,
    setInput,
    isStreaming,
    handleChatCompletion,
    messagesEndRef,
    cancelChatCompletion,
    clearHistory,
  };
};
