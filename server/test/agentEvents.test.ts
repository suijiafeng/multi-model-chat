import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { AgentEventEmitter } from '../src/agent/events/emitter.js';
import type { AgentEvent } from '../src/agent/events/types.js';

test('事件不可变，运行 ID、序号和订阅按任务隔离', () => {
  const first = new AgentEventEmitter('a');
  const second = new AgentEventEmitter('b');
  const events: AgentEvent[] = [];
  const receive = (event: AgentEvent) => events.push(event);
  const unsubscribe = first.subscribe(receive);
  second.subscribe(receive);
  first.emit({ type: 'run.started' });
  second.emit({ type: 'run.started' });
  unsubscribe();
  first.emit({ type: 'run.cancelled' });
  second.emit({ type: 'text.delta', text: '你好' });
  assert.ok(events.every(Object.isFrozen));
  assert.deepEqual(events, [
    { runId: 'a', sequence: 1, type: 'run.started' },
    { runId: 'b', sequence: 1, type: 'run.started' },
    { runId: 'b', sequence: 2, type: 'text.delta', text: '你好' },
  ]);
});

test('监听期间取消任务并清理订阅，所有监听器仍按顺序收到终态', () => {
  const emitter = new AgentEventEmitter('run');
  const order: string[] = [];
  emitter.subscribe(({ type }) => {
    order.push('a:' + type);
    if (type === 'run.started') {
      emitter.emit({ type: 'run.cancelled' });
      emitter.clear();
    }
  });
  emitter.subscribe(({ type }) => order.push('b:' + type));
  emitter.emit({ type: 'run.started' });
  emitter.emit({ type: 'step.started', step: 1 });
  assert.deepEqual(order, ['a:run.started', 'b:run.started', 'a:run.cancelled', 'b:run.cancelled']);
});

test('同步抛错或异步拒绝不阻断其他监听器，也不产生未处理的拒绝', async () => {
  const emitter = new AgentEventEmitter('run');
  const received: number[] = [];
  emitter.subscribe(() => { throw new Error('同步失败'); });
  emitter.subscribe(async () => { throw new Error('异步失败'); });
  emitter.subscribe(({ sequence }) => received.push(sequence));
  emitter.emit({ type: 'run.started' });
  emitter.emit({ type: 'run.completed' });
  await setImmediate();
  assert.deepEqual(received, [1, 2]);
});
