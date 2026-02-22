import { Router, type Request, type Response } from 'express';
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
import { isConflictResult, isRecord } from '../types.js';

const router = Router();
router.use(requireAuth);

const summaryConflict = (res: Response): void => {
  res.status(409).json({ message: '会话内容或摘要边界已变更，请重新加载后再压缩' });
};

router.get('/', (req: Request, res: Response) => {
  res.json({ sessions: listChatSessions(req.session.userId!) });
});

router.get('/search', (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.json({ sessions: searchChatSessions(req.session.userId!, q) });
});

router.post('/', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { id, title = '新对话', model = '', pinned = false, systemPrompt = '', contextSummary } = body;
  if (typeof contextSummary === 'string' && contextSummary.trim()) {
    summaryConflict(res);
    return;
  }
  const session = createChatSession(req.session.userId!, {
    id,
    title,
    model,
    pinned,
    systemPrompt,
  });
  res.json({ session });
});

router.post('/import', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { sessions } = body;
  if (!Array.isArray(sessions)) {
    res.status(400).json({ message: 'sessions 必须是数组' });
    return;
  }
  const result = importChatSessions(req.session.userId!, sessions);
  res.json(result);
});

router.delete('/', (req: Request, res: Response) => {
  clearChatSessions(req.session.userId!);
  res.json({ ok: true });
});

router.get('/:id', (req: Request, res: Response) => {
  const session = getChatSession(req.session.userId!, req.params.id);
  if (!session) {
    res.status(404).json({ message: '会话不存在' });
    return;
  }
  res.json({ session });
});

router.patch('/:id', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const session = updateChatSession(req.session.userId!, req.params.id, {
    title: body.title,
    model: body.model,
    pinned: body.pinned,
    systemPrompt: body.systemPrompt,
    contextSummary: body.contextSummary,
    compressedUntilId: body.compressedUntilId,
    compressedCount: body.compressedCount,
    expectedRevision: body.expectedRevision,
    touch: body.touch,
  });
  if (!session) {
    res.status(404).json({ message: '会话不存在' });
    return;
  }
  if (isConflictResult(session)) {
    summaryConflict(res);
    return;
  }
  res.json({ session });
});

router.delete('/:id', (req: Request, res: Response) => {
  deleteChatSession(req.session.userId!, req.params.id);
  res.json({ ok: true });
});

router.get('/:id/messages', (req: Request, res: Response) => {
  const all = req.query.all === 'true';
  if (all) {
    const messages = getAllChatMessages(req.session.userId!, req.params.id);
    if (!messages) {
      res.status(404).json({ message: '会话不存在' });
      return;
    }
    res.json({ messages });
    return;
  }
  const rawLimit = typeof req.query.limit === 'string' ? req.query.limit : '';
  const rawOffset = typeof req.query.offset === 'string' ? req.query.offset : '';
  const limit = Math.min(Math.max(parseInt(rawLimit, 10) || 30, 1), 200);
  const offset = Math.max(parseInt(rawOffset, 10) || 0, 0);
  const messages = getChatMessagesPaged(req.session.userId!, req.params.id, limit, offset);
  if (!messages) {
    res.status(404).json({ message: '会话不存在' });
    return;
  }
  res.json({ messages });
});

router.post('/:id/messages', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const msg = body.message;
  if (!isRecord(msg)) {
    res.status(400).json({ message: 'message 不能为空' });
    return;
  }
  const saved = upsertChatMessage(req.session.userId!, req.params.id, msg);
  if (!saved) {
    res.status(404).json({ message: '会话不存在' });
    return;
  }
  if (isConflictResult(saved)) {
    res.status(409).json({ message: '消息 ID 冲突' });
    return;
  }
  res.json({ message: saved });
});

router.delete('/:id/messages/:msgId', (req: Request, res: Response) => {
  deleteChatMessage(req.session.userId!, req.params.id, req.params.msgId);
  res.json({ ok: true });
});

router.post('/:id/messages/bulk-delete', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
  deleteChatMessagesByIds(req.session.userId!, req.params.id, ids);
  res.json({ ok: true });
});

router.post('/:id/messages/:msgId/edit-truncate', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { message, deleteIds = [] } = body;
  if (!isRecord(message)) {
    res.status(400).json({ message: 'message 不能为空' });
    return;
  }
  if (!Array.isArray(deleteIds)) {
    res.status(400).json({ message: 'deleteIds 必须是数组' });
    return;
  }
  const safeDeleteIds = deleteIds.filter((id): id is string => typeof id === 'string' && id.length > 0);
  const saved = editChatMessageAndTruncate(
    req.session.userId!,
    req.params.id,
    { ...message, id: req.params.msgId },
    safeDeleteIds
  );
  if (!saved) {
    res.status(404).json({ message: '会话不存在' });
    return;
  }
  if (isConflictResult(saved)) {
    res.status(409).json({ message: '消息 ID 冲突' });
    return;
  }
  res.json({ message: saved });
});

export default router;
