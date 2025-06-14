import React, { useCallback, useState, useLayoutEffect, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useChat } from '../hooks';
import Sidebar from './Sidebar';
import ChatMessage from './ChatMessage';
import ChatHeader from './ChatHeader';
import ChatInput from './ChatInput';
import { useTheme } from '../contexts/ThemeContext';
import { createSession } from '../store/db';

const NEAR_BOTTOM_PX = 80;

// 抽离独立的记忆化消息列表，避免输入区每次按键重绘整棵历史消息树
const MessageList = React.memo(({ messages, isStreaming, mutedTextClass, messagesEndRef }) => {
  const isEmpty = messages.length === 0 && !isStreaming;
  return (
    <div className="mx-auto min-h-full max-w-3xl pb-44 pt-10">
      {isEmpty && (
        <div className="flex h-[40vh] items-end justify-center">
          <div className="select-none pb-10 text-center">
            <div className={`text-lg md:text-4xl ${mutedTextClass}`}>今天想聊些什么呢？</div>
          </div>
        </div>
      )}
      {messages.map((message, index) => (
        <ChatMessage
          key={message.id}
          message={message.text}
          isUser={message.isUser}
          isTyping={!message.isUser && index === messages.length - 1 && isStreaming}
        />
      ))}
      <div ref={messagesEndRef} />
    </div>
  );
});

MessageList.displayName = 'MessageList';

const ChatInterface = () => {
  const { chatId } = useParams();
  const navigate = useNavigate();
  const [sessionId, setSessionId] = useState(null);
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState(null);

  const scrollContainerRef = useRef(null);
  const isNearBottomRef = useRef(true);

  const {
    messages,
    input,
    setInput,
    isStreaming,
    handleChatCompletion,
    messagesEndRef,
    cancelChatCompletion,
  } = useChat(sessionId);

  const { classes } = useTheme();

  useEffect(() => {
    setSessionId(chatId || null);
    isNearBottomRef.current = true;
  }, [chatId]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, messagesEndRef]);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  }, []);

  const handleSubmit = useCallback(
    async (e) => {
      e.preventDefault();
      if (isStreaming) {
        cancelChatCompletion();
        return;
      }
      const trimmed = input.trim();
      if (!trimmed) return;

      isNearBottomRef.current = true;
      let activeSessionId = sessionId;
      let isNewSession = false;
      if (!activeSessionId) {
        const session = await createSession('新对话');
        activeSessionId = session.id;
        isNewSession = true;
        navigate(`/c/${activeSessionId}`, { replace: true });
        setSidebarRefreshKey((k) => k + 1);
      }

      const conversation = [
        ...messages.map((msg) => ({
          role: msg.isUser ? 'user' : 'assistant',
          content: msg.text,
        })),
        { role: 'user', content: trimmed },
      ];

      await handleChatCompletion(trimmed, conversation, isNewSession ? activeSessionId : undefined);
      if (conversation.length === 1) {
        setSidebarRefreshKey((k) => k + 1);
      }
    },
    [input, isStreaming, messages, sessionId, handleChatCompletion, cancelChatCompletion, navigate]
  );

  const toggleSidebar = useCallback(() => {
    setIsSidebarOpen((prev) => !prev);
  }, []);

  useLayoutEffect(() => {
    const handleResize = () => setIsSidebarOpen(window.innerWidth >= 1024);
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (isSidebarOpen === null) return null;

  const isEmpty = messages.length === 0 && !isStreaming;

  return (
    <div className={`flex h-screen ${classes.bg} ${classes.text} ${classes.themeTransition}`}>
      <Sidebar isOpen={isSidebarOpen} onClose={toggleSidebar} refreshKey={sidebarRefreshKey} />
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <ChatHeader toggleSidebar={toggleSidebar} />
        <div className="relative flex-1 overflow-hidden">
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="h-full overflow-y-auto px-4 md:px-8"
          >
            <MessageList
              messages={messages}
              isStreaming={isStreaming}
              mutedTextClass={classes.mutedText}
              messagesEndRef={messagesEndRef}
            />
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
    </div>
  );
};

export default ChatInterface;
