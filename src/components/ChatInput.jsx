import React from 'react';
import { Send, CircleStop } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../hooks';

export default function ChatInput({ input, setInput, handleSubmit, isStreaming, isEmpty }) {
  const { classes, isDark } = useTheme();
  const { t } = useLanguage();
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
      className={`inset-x-0 z-20 px-4 ${classes.themeTransition} ${
        isEmpty ? 'absolute top-1/2 -translate-y-1/2' : 'absolute bottom-0 pb-6 pt-10'
      }`}
    >
      <form onSubmit={handleSubmit} className="mx-auto max-w-3xl">
        <div
          className={`flex items-center gap-3 rounded-[28px] border px-4 py-3 ${classes.input} ${classes.border} ${classes.themeTransition}`}
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            className="flex-1 bg-transparent text-base outline-none"
            placeholder={t('enterMessage')}
          />
          <button
            type="submit"
            disabled={!canSend}
            aria-label={isStreaming ? '停止生成' : t('send')}
            className={`flex h-11 w-11 items-center justify-center rounded-full ${classes.themeTransition} ${
              canSend
                ? isDark
                  ? 'bg-white text-[#212121]'
                  : 'bg-[#1f1f1f] text-white'
                : isDark
                  ? 'cursor-not-allowed bg-white/10 text-white/60'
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
