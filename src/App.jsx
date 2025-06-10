import React, { useState, useRef, useEffect } from 'react';
import ChatHeader from './components/ChatHeader';
import ChatMessage from './components/ChatMessage';
import ChatInput from './components/ChatInput';
import { buildDemoReply } from './constants/demoReplies';

export default function App() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const stopFlagRef = useRef(false);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleNewChat = () => {
    stopFlagRef.current = true;
    setIsStreaming(false);
    setMessages([]);
    setInput('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isStreaming) {
      stopFlagRef.current = true;
      setIsStreaming(false);
      return;
    }

    const userMsg = { id: `u-${Date.now()}`, text: input, isUser: true };
    const aiId = `a-${Date.now() + 1}`;
    const aiMsg = { id: aiId, text: '', isUser: false };
    const nextHistory = [...messages, userMsg];

    setMessages([...nextHistory, aiMsg]);
    setInput('');
    setIsStreaming(true);
    stopFlagRef.current = false;

    const reply = buildDemoReply(
      nextHistory.map((m) => ({ role: m.isUser ? 'user' : 'assistant', content: m.text }))
    );

    for (const ch of reply) {
      if (stopFlagRef.current) break;
      await new Promise((r) => setTimeout(r, 24));
      if (stopFlagRef.current) break;
      setMessages((prev) =>
        prev.map((m) => (m.id === aiId ? { ...m, text: m.text + ch } : m))
      );
    }
    setIsStreaming(false);
  };

  const isEmpty = messages.length === 0 && !isStreaming;

  return (
    <div className="flex h-screen flex-col bg-[#f7f7f8] text-[#1f1f1f]">
      <ChatHeader onNewChat={handleNewChat} />
      <div className="relative flex-1 overflow-hidden">
        <div className="h-full overflow-y-auto px-4 md:px-8">
          <div className="mx-auto min-h-full max-w-3xl pb-36 pt-10">
            {isEmpty && (
              <div className="flex h-[36vh] items-end justify-center pb-10">
                <div className="text-2xl text-gray-500">今天想聊些什么呢？</div>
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
