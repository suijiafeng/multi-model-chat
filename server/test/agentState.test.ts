import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentError } from '../src/agent/errors.js';
import { assertTransition, isTerminal } from '../src/agent/state.js';
import type { AgentStatus } from '../src/agent/types.js';

const active = ['running', 'calling_model', 'executing_tool'] as const;
const terminal = ['completed', 'cancelled', 'failed', 'limited'] as const;
const statuses: AgentStatus[] = ['idle', ...active, ...terminal];

test('任务允许多轮模型和工具交替执行，不能跳过模型直接执行工具或提交工具结果为最终回答', () => {
  const path: AgentStatus[] = ['idle', 'running', 'calling_model', 'executing_tool', 'calling_model', 'completed'];
  for (let i = 1; i < path.length; i++) assertTransition(path[i - 1], path[i]);
  assertTransition('running', 'completed');
  assert.throws(() => assertTransition('running', 'executing_tool'), { code: 'INVALID_STATE' });
  assert.throws(() => assertTransition('executing_tool', 'completed'), { code: 'INVALID_STATE' });
});

test('任务允许启动前取消或超限，活动期间还可因异常失败', () => {
  for (const status of ['idle', ...active] as const) {
    assert.equal(isTerminal(status), false);
    assertTransition(status, 'cancelled');
    assertTransition(status, 'limited');
    assert.throws(() => assertTransition(status, status), { code: 'INVALID_STATE' });
  }
  assert.throws(() => assertTransition('idle', 'failed'), { code: 'INVALID_STATE' });
  for (const status of active) assertTransition(status, 'failed');
});

test('所有终态均拒绝再次流转，包括重复结束', () => {
  for (const from of terminal) {
    assert.equal(isTerminal(from), true);
    for (const to of statuses) {
      assert.throws(() => assertTransition(from, to), { name: 'AgentError', code: 'INVALID_STATE' });
    }
  }
});

test('取消和超时错误名称与 AbortSignal 约定一致', () => {
  assert.equal(new AgentError('CANCELLED').name, 'AbortError');
  assert.equal(new AgentError('TIMEOUT').name, 'TimeoutError');
  assert.equal(new AgentError('INTERNAL_ERROR').name, 'AgentError');
});
