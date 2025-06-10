import React from 'react';
import { Send, CircleStop } from 'lucide-react';

export default function ChatInput({ input, setInput, handleSubmit, isStreaming, isEmpty }) {
  const canSend = isStreaming || Boolean(input.trim());

  const handleKeyDown = (e) => {
    if (e.key === 'Escape' && input) {
      e.preventDefault();
      setInput('');
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canSend) handleSubmit(e);
    }
  };

  return (
    <div
      className={`inset-x-0 z-20 px-4 ${
        isEmpty
          ? 'absolute top-1/2 -translate-y-1/2'
          : 'absolute bottom-0 bg-gradient-to-t from-[#f7f7f8] via-[#f7f7f8]/95 to-transparent pb-6 pt-8'
      }`}
    >
      <form onSubmit={handleSubmit} className="mx-auto max-w-3xl">
        <div className="flex items-center gap-3 rounded-[28px] border border-gray-300 bg-white px-4 py-2.5 shadow-sm">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            className="flex-1 bg-transparent text-base outline-none placeholder:text-gray-400"
            placeholder="输入你的问题...（Enter 发送，Esc 清空）"
          />
          <button
            type="submit"
            disabled={!canSend}
            aria-label={isStreaming ? '停止生成' : '发送消息'}
            className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
              canSend
                ? 'bg-[#1f1f1f] text-white hover:bg-black/85'
                : 'cursor-not-allowed bg-black/10 text-black/40'
            }`}
          >
            {isStreaming ? <CircleStop size={18} /> : <Send size={18} />}
          </button>
        </div>
      </form>
    </div>
  );
}
