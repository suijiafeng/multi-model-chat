// 会话导出：把当前会话的全部消息导出为 Markdown 文件下载（兼容本地 IDB 与云端同步）。

import { getAllSessions, getSessionById, loadAllMessagesForSession } from '../store/db';

const sanitizeFilename = (name) => name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60) || 'chat';

/** 导出全部会话为单个 Markdown 文件（个人设置里的数据管理功能） */
export const exportAllSessionsAsMarkdown = async () => {
  // 经 getAllSessions 拿列表：天然只包含当前用户的会话（数据隔离），且标题已解密
  const sessions = await getAllSessions();
  if (!sessions.length) return 0;

  const lines = [`# 全部对话导出`, '', `> 导出时间：${new Date().toLocaleString()}`, ''];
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

/** 导出指定会话为 Markdown 文件（浏览器下载） */
export const exportSessionAsMarkdown = async (sessionId) => {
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
