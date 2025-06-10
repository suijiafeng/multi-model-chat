import React from 'react';
import { MessageSquare, Plus } from 'lucide-react';

export default function ChatHeader({ onNewChat }) {
  return (
    <header className="flex h-14 items-center justify-between border-b border-gray-200 bg-white px-5">
      <div className="flex items-center gap-2 font-semibold text-[#1f1f1f]">
        <MessageSquare size={18} />
        <span>AI Chat</span>
      </div>
      <button
        type="button"
        onClick={onNewChat}
        className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100"
      >
        <Plus size={16} />
        <span>新对话</span>
      </button>
    </header>
  );
}
