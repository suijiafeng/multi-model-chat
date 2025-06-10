import React from 'react';
import { Loader } from 'lucide-react';

const ChatMessage = React.memo(({ message, isUser, isTyping }) => {
  return (
    <div className={`mb-6 flex ${isUser ? 'justify-end' : 'justify-start'}`}>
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
      </div>
    </div>
  );
});

ChatMessage.displayName = 'ChatMessage';

export default ChatMessage;
