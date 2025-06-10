import React from 'react';
import { MessageSquare } from 'lucide-react';

export default function App() {
  return (
    <div className="flex h-screen flex-col bg-[#f7f7f8] text-[#1f1f1f]">
      <header className="flex h-14 items-center justify-between border-b border-gray-200 bg-white px-6">
        <div className="flex items-center gap-2 font-semibold">
          <MessageSquare size={20} />
          <span>AI Chat</span>
        </div>
        <span className="text-xs text-gray-500">v0.0.1</span>
      </header>
      <main className="flex flex-1 items-center justify-center px-4">
        <div className="max-w-md text-center">
          <h1 className="text-2xl font-semibold">AI Chat 原型脚手架已就绪</h1>
          <p className="mt-2 text-sm text-gray-500">
            Vite + React + Tailwind 基础工程配置完成，下一步接入单页对话流与本地模拟流式输出。
          </p>
        </div>
      </main>
    </div>
  );
}
