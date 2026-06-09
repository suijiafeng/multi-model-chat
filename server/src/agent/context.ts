import { randomUUID } from 'node:crypto';
import { addAbortListener } from 'node:events';
import type { ModelMessage } from '../../../shared/llmProtocol.js';
import { AgentError } from './errors.js';
import { AgentEventEmitter } from './events/emitter.js';
import { assertTransition, isTerminal } from './state.js';
import type {
  AgentFailureCode,
  AgentLimitCode,
  AgentOutcome,
  AgentPhase,
  AgentProgress,
  AgentRunOptions,
  AgentRunResult,
  AgentStatus,
} from './types.js';

/** 只属于一次运行。模型与工具共享本次取消信号，不接管调用方的控制器。 */
export class AgentContext {
  readonly runId = randomUUID();
  readonly model: string;
  readonly messages: ModelMessage[];
  readonly #events = new AgentEventEmitter(this.runId);
  readonly #controller = new AbortController();
  #abortListener?: ReturnType<typeof addAbortListener>;
  #status: AgentStatus = 'idle';
  #result?: AgentRunResult;

  constructor({ model, messages, signal, onEvent }: AgentRunOptions) {
    this.model = model.trim();
    if (!this.model || !messages.length) throw new AgentError('INVALID_INPUT');
    this.messages = structuredClone([...messages]);
    if (onEvent) this.#events.subscribe(onEvent);
    if (!signal) return;

    const abort = () => {
      if (signal.reason instanceof Error && signal.reason.name === 'TimeoutError') this.limit('TIMEOUT');
      else this.cancel();
    };
    if (signal.aborted) abort();
    else this.#abortListener = addAbortListener(signal, abort);
  }

  get status(): AgentStatus {
    return this.#status;
  }

  get result(): AgentRunResult | undefined {
    return this.#result;
  }

  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  start(): void {
    assertTransition(this.#status, 'running');
    this.#status = 'running';
    this.#events.emit({ type: 'run.started' });
  }

  enter(phase: AgentPhase): void {
    assertTransition(this.#status, phase);
    this.#status = phase;
  }

  report(progress: AgentProgress): void {
    const inModel = this.#status === 'calling_model';
    const inTool = this.#status === 'executing_tool';
    if (
      (!inModel && !inTool) ||
      (progress.type.startsWith('tool.') && !inTool) ||
      (progress.type === 'text.delta' && !inModel)
    ) {
      throw new AgentError('INVALID_STATE');
    }
    this.#events.emit(progress);
  }

  complete(text: string): void {
    this.#finish({ status: 'completed', text });
  }

  cancel(): void {
    this.#finish({ status: 'cancelled', code: 'CANCELLED' });
  }

  limit(code: AgentLimitCode = 'LIMIT_EXCEEDED'): void {
    this.#finish({ status: 'limited', code });
  }

  fail(code: AgentFailureCode = 'INTERNAL_ERROR'): void {
    this.#finish({ status: 'failed', code });
  }

  #finish(outcome: AgentOutcome): void {
    // 取消、超时和异步回调可能同时结束任务。先确定唯一结果，再通知下游。
    if (isTerminal(this.#status)) return;
    assertTransition(this.#status, outcome.status);
    this.#status = outcome.status;
    this.#result = Object.freeze({ runId: this.runId, ...outcome });
    this.#abortListener?.[Symbol.dispose]();
    this.#abortListener = undefined;
    if (outcome.status !== 'completed') this.#controller.abort(new AgentError(outcome.code));

    switch (outcome.status) {
      case 'completed':
        this.#events.emit({ type: 'run.completed' });
        break;
      case 'cancelled':
        this.#events.emit({ type: 'run.cancelled' });
        break;
      case 'limited':
        this.#events.emit({ type: 'run.limited', code: outcome.code });
        break;
      case 'failed':
        this.#events.emit({ type: 'run.failed', code: outcome.code });
        break;
    }
    this.#events.clear();
  }
}
