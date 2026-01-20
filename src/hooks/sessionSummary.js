import { getSessionById, loadAllMessagesForSession, setSessionContextSummary } from '../store/db';
import { generateContextSummary } from '../apis/chat';
import { buildCompressionSlice } from '../utils/contextCompression';
import i18n from '../locales/i18n';

export const EMPTY_COMPRESSION = { contextSummary: '', compressedUntilId: '', compressedCount: 0 };

export const readSummary = (session) =>
  session?.contextSummary && session.compressedUntilId
    ? {
        contextSummary: session.contextSummary,
        compressedUntilId: session.compressedUntilId,
        compressedCount: Number(session.compressedCount) || 0,
      }
    : EMPTY_COMPRESSION;

const changedHistory = () =>
  Object.assign(new Error(i18n.t('compressHistoryChanged')), { status: 409 });

// 读取版本后再取消息。生成期间的并发写入由存储层按 expectedRevision 拒绝。
export async function updateSessionSummary({
  sessionId, current, loadedMessages, target, signal, contextTokens, useLocal, editedText,
}) {
  const session = await getSessionById(sessionId);
  signal.throwIfAborted();
  const saved = readSummary(session);
  if (!session || saved.contextSummary !== current.contextSummary ||
      saved.compressedUntilId !== current.compressedUntilId) {
    throw changedHistory();
  }

  let next;
  let addedCount = 0;
  if (editedText !== undefined) {
    const text = editedText.trim();
    next = text ? { ...current, contextSummary: text } : EMPTY_COMPRESSION;
  } else {
    // 页面只显示最新一页。首次压缩必须从真正的第一条开始，后续从已保存边界继续。
    const history = await loadAllMessagesForSession(sessionId);
    signal.throwIfAborted();
    const offset = history.length - loadedMessages.length;
    if (offset < 0 || loadedMessages.some((msg, index) => {
      const stored = history[offset + index];
      return msg.id !== stored.id || msg.text !== stored.text ||
        Boolean(msg.isError) !== Boolean(stored.isError) ||
        (msg.activeVersionIndex ?? 0) !== (stored.activeVersionIndex ?? 0);
    })) {
      throw changedHistory();
    }
    const slice = buildCompressionSlice(history, { compressedUntilId: current.compressedUntilId });
    if (slice.boundaryMissing) throw changedHistory();
    if (!slice.hasCompressible) return null;
    const contextSummary = await generateContextSummary({
      ...target,
      messagesToCompress: slice.toCompress,
      existingSummary: current.contextSummary,
      contextTokens,
      useLocal,
      signal,
    });
    if (!contextSummary.trim()) throw new Error(i18n.t('compressEmptyResult'));
    next = {
      contextSummary,
      compressedUntilId: slice.boundaryMessageId,
      compressedCount: slice.nextCompressedCount,
    };
    addedCount = slice.toCompress.length;
  }

  signal.throwIfAborted();
  await setSessionContextSummary(sessionId, { ...next, expectedRevision: session.contextRevision ?? 0 });
  signal.throwIfAborted();
  return { next, addedCount };
}
