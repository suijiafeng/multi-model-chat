import { Router } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import {
  listChatSessions,
  getChatSession,
  createChatSession,
  updateChatSession,
  deleteChatSession,
  clearChatSessions,
  getChatMessagesPaged,
  getAllChatMessages,
  upsertChatMessage,
  deleteChatMessage,
  deleteChatMessagesByIds,
  editChatMessageAndTruncate,
  searchChatSessions,
  importChatSessions,
} from '../db.js';

const router = Router();
router.use(requireAuth);

const summaryConflict = (res) =>
  res.status(409).json({ message: '会话内容或摘要边界已变更，请重新加载后再压缩' });

router.get('/', (req, res) => {
  res.json({ sessions: listChatSessions(req.session.userId) });
});

router.get('/search', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.json({ sessions: searchChatSessions(req.session.userId, q) });
});

router.post('/', (req, res) => {
  const {
    id,
    title = '新对话',
    model = '',
    pinned = false,
    systemPrompt = '',
    contextSummary,
  } = req.body || {};
  // 新会话尚没有消息。带摘要的历史会话须走导入，确保边界与消息一起写入。
  if (typeof contextSummary === 'string' && contextSummary.trim()) return summaryConflict(res);
  const session = createChatSession(req.session.userId, {
    id,
    title,
    model,
    pinned,
    systemPrompt,
  });
  res.json({ session });
});

router.post('/import', (req, res) => {
  const { sessions } = req.body || {};
  if (!Array.isArray(sessions)) {
    return res.status(400).json({ message: 'sessions 必须是数组' });
  }
  const result = importChatSessions(req.session.userId, sessions);
  res.json(result);
});

router.delete('/', (req, res) => {
  clearChatSessions(req.session.userId);
  res.json({ ok: true });
});

router.get('/:id', (req, res) => {
  const session = getChatSession(req.session.userId, req.params.id);
  if (!session) return res.status(404).json({ message: '会话不存在' });
  res.json({ session });
});

router.patch('/:id', (req, res) => {
  const {
    title,
    model,
    pinned,
    systemPrompt,
    contextSummary,
    compressedUntilId,
    compressedCount,
    expectedRevision,
    touch,
  } = req.body || {};
  const session = updateChatSession(req.session.userId, req.params.id, {
    title,
    model,
    pinned,
    systemPrompt,
    contextSummary,
    compressedUntilId,
    compressedCount,
    expectedRevision,
    touch,
  });
  if (!session) return res.status(404).json({ message: '会话不存在' });
  if (session.conflict) return summaryConflict(res);
  res.json({ session });
});

router.delete('/:id', (req, res) => {
  deleteChatSession(req.session.userId, req.params.id);
  res.json({ ok: true });
});

router.get('/:id/messages', (req, res) => {
  const all = req.query.all === 'true';
  if (all) {
    const messages = getAllChatMessages(req.session.userId, req.params.id);
    if (!messages) return res.status(404).json({ message: '会话不存在' });
    return res.json({ messages });
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 200);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const messages = getChatMessagesPaged(req.session.userId, req.params.id, limit, offset);
  if (!messages) return res.status(404).json({ message: '会话不存在' });
  res.json({ messages });
});

router.post('/:id/messages', (req, res) => {
  const msg = req.body?.message;
  if (!msg || typeof msg !== 'object') {
    return res.status(400).json({ message: 'message 不能为空' });
  }
  const saved = upsertChatMessage(req.session.userId, req.params.id, msg);
  if (!saved) return res.status(404).json({ message: '会话不存在' });
  if (saved.conflict) return res.status(409).json({ message: '消息 ID 冲突' });
  res.json({ message: saved });
});

router.delete('/:id/messages/:msgId', (req, res) => {
  deleteChatMessage(req.session.userId, req.params.id, req.params.msgId);
  res.json({ ok: true });
});

router.post('/:id/messages/bulk-delete', (req, res) => {
  const ids = Array.isArray(req.body?.ids)
    ? req.body.ids.filter((id) => typeof id === 'string' && id)
    : [];
  deleteChatMessagesByIds(req.session.userId, req.params.id, ids);
  res.json({ ok: true });
});

router.post('/:id/messages/:msgId/edit-truncate', (req, res) => {
  const { message, deleteIds = [] } = req.body || {};
  if (!message || typeof message !== 'object') {
    return res.status(400).json({ message: 'message 不能为空' });
  }
  if (!Array.isArray(deleteIds)) {
    return res.status(400).json({ message: 'deleteIds 必须是数组' });
  }
  const safeDeleteIds = deleteIds.filter((id) => typeof id === 'string' && id);
  const saved = editChatMessageAndTruncate(
    req.session.userId,
    req.params.id,
    { ...message, id: req.params.msgId },
    safeDeleteIds
  );
  if (!saved) return res.status(404).json({ message: '会话不存在' });
  if (saved.conflict) return res.status(409).json({ message: '消息 ID 冲突' });
  res.json({ message: saved });
});

export default router;
