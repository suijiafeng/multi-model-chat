import i18n from '../locales/i18n';
import { getAllSessions, getSessionById, loadAllMessagesForSession } from '../store/db';
import type { ChatMessage } from '../types';
import { downloadBlob } from './download';

const sanitizeFilename = (name: string): string =>
  name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60) || 'chat';

export const formatMessagesAsMarkdown = (messages: readonly ChatMessage[]): string => {
  const lines: string[] = [];
  for (const msg of messages) {
    const roleHeader = msg.isUser
      ? i18n.t('exportRoleUser')
      : msg.model
        ? `${i18n.t('exportRoleAssistant')} · ${msg.model}`
        : i18n.t('exportRoleAssistant');
    lines.push(`## ${roleHeader}`);
    if (msg.attachments?.length) {
      msg.attachments.forEach((a) => lines.push(`> ${i18n.t('exportAttachmentLine', { name: a.name })}`));
    }
    if (msg.images?.length) {
      lines.push(`> ${i18n.t('exportImagesLine', { n: msg.images.length })}`);
    }
    if (msg.reasoning?.trim()) {
      lines.push(
        '',
        `<details><summary>${i18n.t('thinkingProcess')}</summary>`,
        '',
        msg.reasoning.trim(),
        '',
        '</details>'
      );
    }
    const body = msg.text?.trim();
    if (body) {
      lines.push('', msg.text, '');
    } else if (!msg.images?.length && !msg.attachments?.length && !msg.reasoning?.trim()) {
      lines.push('', i18n.t('exportEmptyMessage'), '');
    } else {
      lines.push('');
    }
  }
  return lines.join('\n');
};

export const exportAllSessionsAsMarkdown = async (): Promise<number> => {
  const sessions = await getAllSessions();
  if (!sessions.length) return 0;

  const lines = [
    `# ${i18n.t('exportAllHeading')}`,
    '',
    `> ${i18n.t('exportTimeLine', { time: new Date().toLocaleString() })}`,
    '',
  ];
  for (const session of sessions) {
    const messages = await loadAllMessagesForSession(session.id);
    lines.push(`# ${session.title || i18n.t('exportDefaultTitle')}`, '');
    lines.push(formatMessagesAsMarkdown(messages));
    lines.push('---', '');
  }

  downloadBlob(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }), 'all_chats.md');
  return sessions.length;
};

export const exportSessionAsMarkdown = async (sessionId: string): Promise<void> => {
  const [session, messages] = await Promise.all([
    getSessionById(sessionId),
    loadAllMessagesForSession(sessionId),
  ]);
  const title = session?.title || i18n.t('exportDefaultTitle');

  const lines = [
    `# ${title}`,
    '',
    `> ${i18n.t('exportTimeLine', { time: new Date().toLocaleString() })}`,
    '',
    formatMessagesAsMarkdown(messages),
  ];

  downloadBlob(
    new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }),
    `${sanitizeFilename(title)}.md`
  );
};
