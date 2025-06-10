import React, { useState, useRef, useEffect, useCallback } from 'react';
import ChatHeader from './components/ChatHeader';
import ChatMessage from './components/ChatMessage';
import ChatInput from './components/ChatInput';
import { useTheme } from './contexts/ThemeContext';
import { buildDemoReply } from './constants/demoReplies';

const NEAR_BOTTOM_PX = 80;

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

export default function App() {
  const { classes } = useTheme();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);

  const abortRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const isNearBottomRef = useRef(true);

  const cancelStream = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (isNearBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages]);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  }, []);

  const handleNewChat = useCallback(() => {
    cancelStream();
    setMessages([]);
    setInput('');
    isNearBottomRef.current = true;
  }, [cancelStream]);

  useEffect(() => {
    const onGlobalKeyDown = (e) => {
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [handleNewChat]);

  const handleSubmit = useCallback(
    async (e) => {
      e.preventDefault();
      if (isStreaming) {
        cancelStream();
        return;
      }
      const trimmed = input.trim();
      if (!trimmed) return;

      const controller = new AbortController();
      abortRef.current = controller;
      isNearBottomRef.current = true;

      const userMsg = { id: `u-${Date.now()}`, text: trimmed, isUser: true };
      const aiId = `a-${Date.now() + 1}`;
      const aiMsg = { id: aiId, text: '', isUser: false };
      const nextHistory = [...messages, userMsg];

      setMessages([...nextHistory, aiMsg]);
      setInput('');
      setIsStreaming(true);

      const reply = buildDemoReply(
        nextHistory.map((m) => ({ role: m.isUser ? 'user' : 'assistant', content: m.text }))
      );

      for (const ch of reply) {
        if (controller.signal.aborted) break;
        await sleepWithAbort(24, controller.signal);
        if (controller.signal.aborted) break;
        setMessages((prev) =>
          prev.map((m) => (m.id === aiId ? { ...m, text: m.text + ch } : m))
        );
      }

      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsStreaming(false);
      }
    },
    [input, isStreaming, messages, cancelStream]
  );

  const isEmpty = messages.length === 0 && !isStreaming;

  return (
    <div className={`flex h-screen flex-col ${classes.bg} ${classes.text} ${classes.themeTransition}`}>
      <ChatHeader onNewChat={handleNewChat} />
      <div className="relative flex-1 overflow-hidden">
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="h-full overflow-y-auto px-4 md:px-8"
        >
          <div className="mx-auto min-h-full max-w-3xl pb-36 pt-10">
            {isEmpty && (
              <div className="flex h-[36vh] items-end justify-center pb-10">
                <div className={`select-none text-2xl ${classes.mutedText}`}>今天想聊些什么呢？</div>
              </div>
            )}
            {messages.map((msg, idx) => (
              <ChatMessage
                key={msg.id}
                message={msg.text}
                isUser={msg.isUser}
                isTyping={!msg.isUser && idx === messages.length - 1 && isStreaming}
              />
            ))}
            <div ref={messagesEndRef} />
          </div>
        </div>
        <ChatInput
          input={input}
          setInput={setInput}
          handleSubmit={handleSubmit}
          isStreaming={isStreaming}
          isEmpty={isEmpty}
        />
      </div>
    </div>
  );
}
