import { getAllSessions, getSessionById, loadAllMessagesForSession } from '../store/db';

const sanitizeFilename = (name: string): string =>
  name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60) || 'chat';

export const exportAllSessionsAsMarkdown = async (): Promise<number> => {
  const sessions = await getAllSessions();
  if (!sessions.length) return 0;

  const lines = ['# 全部对话导出', '', `> 导出时间：${new Date().toLocaleString()}`, ''];
  for (const session of sessions) {
    const messages = await loadAllMessagesForSession(session.id);
    lines.push(`# ${session.title || '对话记录'}`, '');
    for (const msg of messages) {
      lines.push(`## ${msg.isUser ? '用户' : msg.model ? `助手 · ${msg.model}` : '助手'}`);
      if (msg.attachments?.length) msg.attachments.forEach((a) => lines.push(`> 附件：${a.name}`));
      if (msg.images?.length) lines.push(`> 附带 ${msg.images.length} 张图片`);
      lines.push('', msg.text || '*（空消息）*', '');
    }
    lines.push('---', '');
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'all_chats.md';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return sessions.length;
};

export const exportSessionAsMarkdown = async (sessionId: string): Promise<void> => {
  const [session, messages] = await Promise.all([
    getSessionById(sessionId),
    loadAllMessagesForSession(sessionId),
  ]);
  const title = session?.title || '对话记录';

  const lines = [`# ${title}`, '', `> 导出时间：${new Date().toLocaleString()}`, ''];
  for (const msg of messages) {
    lines.push(`## ${msg.isUser ? '用户' : msg.model ? `助手 · ${msg.model}` : '助手'}`);
    if (msg.attachments?.length) {
      msg.attachments.forEach((a) => lines.push(`> 附件：${a.name}`));
    }
    if (msg.images?.length) {
      lines.push(`> 附带 ${msg.images.length} 张图片`);
    }
    lines.push('', msg.text || '*（空消息）*', '');
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sanitizeFilename(title)}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};
