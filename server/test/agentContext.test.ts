import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { AgentContext } from '../src/agent/context.js';
import type { AgentEvent } from '../src/agent/events/types.js';

const input = { model: ' demo ', messages: [{ role: 'user', content: '分析项目' }] } as const;
const invalidState = { code: 'INVALID_STATE' };

test('模型和初始消息不能为空，运行前拒绝无效输入', () => {
  assert.throws(() => new AgentContext({ ...input, model: ' ' }), { code: 'INVALID_INPUT' });
  assert.throws(() => new AgentContext({ ...input, messages: [] }), { code: 'INVALID_INPUT' });
});

test('共享输入的任务独立维护消息、运行 ID 和取消信号', () => {
  const content = [{ type: 'text' as const, text: '原文' }];
  const options = { model: 'demo', messages: [{ role: 'user' as const, content }] };
  const first = new AgentContext(options);
  const second = new AgentContext(options);
  assert.notEqual(first.runId, second.runId);
  const parts = first.messages[0].content;
  assert.ok(Array.isArray(parts) && parts[0].type === 'text');
  parts[0].text = '更改';
  first.messages.push({ role: 'assistant', content: '答复' });
  first.cancel();
  assert.equal(content[0].text, '原文');
  assert.deepEqual(second.messages, options.messages);
  assert.equal(second.signal.aborted, false);
  assert.equal(second.status, 'idle');
});

test('模型与工具阶段交替，完成后释放外部监听，不再发送事件或覆盖结果', () => {
  const events: AgentEvent[] = [];
  const source = new AbortController();
  const run = new AgentContext({ ...input, signal: source.signal, onEvent: e => events.push(e) });
  const tool = { type: 'tool.started', name: 'read', toolCallId: 'a' } as const;
  assert.equal(run.model, 'demo');
  assert.equal(run.result, undefined);
  assert.throws(() => run.report(tool), invalidState);
  run.start();
  assert.throws(() => run.start(), invalidState);
  run.enter('calling_model');
  assert.throws(() => run.report(tool), invalidState);
  run.enter('executing_tool');
  run.report(tool);
  assert.throws(() => run.complete('提前结束'), invalidState);
  run.report({ ...tool, type: 'tool.completed' });
  run.enter('calling_model');
  run.report({ type: 'text.delta', text: '完成' });
  run.complete('完成');
  assert.equal(getEventListeners(source.signal, 'abort').length, 0);
  source.abort();
  run.cancel();
  run.fail();
  assert.throws(() => run.report(tool), invalidState);
  assert.deepEqual(run.result, { runId: run.runId, status: 'completed', text: '完成' });
  assert.equal(run.signal.aborted, false);
  assert.deepEqual(events.map(e => e.type), [
    'run.started', 'tool.started', 'tool.completed', 'text.delta', 'run.completed',
  ]);
});

test('启动前收到外部超时信号只发送受限事件，不传递原始错误信息', () => {
  const events: AgentEvent[] = [];
  const signal = AbortSignal.abort(new DOMException('私密内容', 'TimeoutError'));
  const run = new AgentContext({ ...input, signal, onEvent: e => events.push(e) });
  assert.throws(() => run.start(), invalidState);
  assert.throws(() => run.signal.throwIfAborted(), { name: 'TimeoutError', code: 'TIMEOUT' });
  assert.deepEqual(events, [{ type: 'run.limited', code: 'TIMEOUT', sequence: 1, runId: run.runId }]);
  assert.doesNotMatch(run.signal.reason.message, /私密内容/);
});

test('执行中取消会通知下游，取消回调中迟到的失败和完成不能覆盖终态', () => {
  const events: AgentEvent[] = [];
  const source = new AbortController();
  const run = new AgentContext({ ...input, signal: source.signal, onEvent: e => events.push(e) });
  run.start();
  run.enter('calling_model');
  run.enter('executing_tool');
  run.signal.addEventListener('abort', () => run.fail('TOOL_ERROR'));
  source.abort('不公开的取消原因');
  run.complete('迟到的回复');
  assert.equal(run.status, 'cancelled');
  assert.deepEqual(run.result, { runId: run.runId, status: 'cancelled', code: 'CANCELLED' });
  assert.throws(() => run.signal.throwIfAborted(), { name: 'AbortError', code: 'CANCELLED' });
  assert.deepEqual(events.map(e => e.type), ['run.started', 'run.cancelled']);
});

test('失败和超限会中止本次任务，调用方的控制器保持可用', () => {
  const source = new AbortController();
  for (const code of ['MODEL_ERROR', 'LIMIT_EXCEEDED'] as const) {
    const events: AgentEvent[] = [];
    const run = new AgentContext({ ...input, signal: source.signal, onEvent: e => events.push(e) });
    run.start();
    if (code === 'MODEL_ERROR') run.fail(code);
    else run.limit();
    assert.equal(run.signal.reason.code, code);
    assert.equal(source.signal.aborted, false);
    assert.equal(getEventListeners(source.signal, 'abort').length, 0);
    const type = code === 'MODEL_ERROR' ? 'run.failed' : 'run.limited';
    assert.deepEqual(events[1], { type, code, sequence: 2, runId: run.runId });
  }
});
