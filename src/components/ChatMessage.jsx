import React, { useState } from 'react';
import { Loader, Copy, Check } from 'lucide-react';

const ChatMessage = React.memo(({ message, isUser, isTyping }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!message) return;
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 忽略无剪贴板权限时的错误
    }
  };

  return (
    <div className={`group mb-6 flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div className={`flex max-w-[min(720px,85%)] flex-col ${isUser ? 'items-end' : 'items-start'}`}>
        <div
          className={`px-4 py-2.5 text-[15px] leading-7 ${
            isUser
              ? 'rounded-[24px] bg-black/[0.05] text-[#1f1f1f]'
              : 'bg-transparent text-[#1f1f1f]'
          }`}
        >
          <span className="whitespace-pre-wrap break-words">{message}</span>
          {isTyping &&
            (message ? (
              <span className="ml-0.5 inline-block animate-pulse">|</span>
            ) : (
              <Loader size={16} className="inline-block animate-spin text-gray-500" />
            ))}
        </div>
        {!isUser && !isTyping && message && (
          <button
            type="button"
            onClick={handleCopy}
            className="mt-1 flex items-center gap-1 rounded-md px-2 py-1 text-xs text-gray-400 opacity-0 transition-opacity hover:bg-black/5 hover:text-gray-700 group-hover:opacity-100"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        )}
      </div>
    </div>
  );
});

ChatMessage.displayName = 'ChatMessage';

export default ChatMessage;
