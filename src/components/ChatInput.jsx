import React from 'react';
import { Send, CircleStop } from 'lucide-react';

export default function ChatInput({ input, setInput, handleSubmit, isStreaming, isEmpty }) {
  return (
    <div
      className={`inset-x-0 z-20 px-4 ${
        isEmpty ? 'absolute top-1/2 -translate-y-1/2' : 'absolute bottom-0 bg-gradient-to-t from-[#f7f7f8] via-[#f7f7f8]/95 to-transparent pb-6 pt-8'
      }`}
    >
      <form onSubmit={handleSubmit} className="mx-auto max-w-3xl">
        <div className="flex items-center gap-3 rounded-[28px] border border-gray-300 bg-white px-4 py-2.5 shadow-sm">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="flex-1 bg-transparent text-base outline-none placeholder:text-gray-400"
            placeholder="输入你的问题..."
          />
          <button
            type="submit"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1f1f1f] text-white"
          >
            {isStreaming ? <CircleStop size={18} /> : <Send size={18} />}
          </button>
        </div>
      </form>
    </div>
  );
}
