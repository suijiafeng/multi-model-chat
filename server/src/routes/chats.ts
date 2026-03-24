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
import { isConflictResult, isRecord, type ConflictResult } from '../types.js';

const router = Router();
router.use(requireAuth);

const summaryConflict = (res: Response): void => {
  res.status(409).json({ message: '会话内容或摘要边界已变更，请重新加载后再压缩' });
};

const sendResource = <T>(
  res: Response,
  key: 'session' | 'messages' | 'message',
  result: T | ConflictResult | null,
  conflictMessage = '会话内容或摘要边界已变更，请重新加载后再压缩'
): void => {
  if (!result) {
    res.status(404).json({ message: '会话不存在' });
    return;
  }
  if (isConflictResult(result)) {
    res.status(409).json({ message: conflictMessage });
    return;
  }
  res.json({ [key]: result });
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

const MAX_IMPORT_SESSIONS = 500;

const parseStrictNonNegInt = (raw: unknown, fallback: number): number =>
  typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : fallback;

router.post('/import', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const { sessions } = body;
  if (!Array.isArray(sessions)) {
    res.status(400).json({ message: 'sessions 必须是数组' });
    return;
  }
  if (sessions.length > MAX_IMPORT_SESSIONS) {
    res.status(400).json({ message: `单次最多导入 ${MAX_IMPORT_SESSIONS} 个会话，请分批导入` });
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
  sendResource(res, 'session', getChatSession(req.session.userId!, req.params.id));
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
  sendResource(res, 'session', session);
});

router.delete('/:id', (req: Request, res: Response) => {
  deleteChatSession(req.session.userId!, req.params.id);
  res.json({ ok: true });
});

router.get('/:id/messages', (req: Request, res: Response) => {
  if (req.query.all === 'true') {
    sendResource(res, 'messages', getAllChatMessages(req.session.userId!, req.params.id));
    return;
  }
  const limit = Math.min(Math.max(parseStrictNonNegInt(req.query.limit, 30), 1), 200);
  const offset = parseStrictNonNegInt(req.query.offset, 0);
  sendResource(res, 'messages', getChatMessagesPaged(req.session.userId!, req.params.id, limit, offset));
});

router.post('/:id/messages', (req: Request, res: Response) => {
  const body = isRecord(req.body) ? req.body : {};
  const msg = body.message;
  if (!isRecord(msg)) {
    res.status(400).json({ message: 'message 不能为空' });
    return;
  }
  sendResource(res, 'message', upsertChatMessage(req.session.userId!, req.params.id, msg), '消息 ID 冲突');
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
  sendResource(res, 'message', saved, '消息 ID 冲突');
});

export default router;
