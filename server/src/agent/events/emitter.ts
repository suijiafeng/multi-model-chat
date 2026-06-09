import type { AgentEvent, AgentEventListener, AgentEventPayload } from './types.js';

interface Delivery {
  event: AgentEvent;
  listeners: AgentEventListener[];
}

async function notify(listener: AgentEventListener, event: AgentEvent): Promise<void> {
  try {
    await listener(event);
  } catch {
    // 观察者的异常或异步拒绝不能中断任务，也不能阻止其他观察者收到通知。
  }
}

export class AgentEventEmitter {
  readonly #listeners = new Set<AgentEventListener>();
  readonly #pending: Delivery[] = [];
  #sequence = 0;

  constructor(private readonly runId: string) {}

  subscribe(listener: AgentEventListener): () => void {
    const subscription: AgentEventListener = (event) => listener(event);
    this.#listeners.add(subscription);
    return () => { this.#listeners.delete(subscription); };
  }

  emit(payload: AgentEventPayload): void {
    const event = Object.freeze({ ...payload, runId: this.runId, sequence: ++this.#sequence });
    // 发布时固定接收者。监听器同步取消任务并清理订阅时，终态仍按序送达。
    this.#pending.push({ event, listeners: [...this.#listeners] });
    if (this.#pending.length > 1) return;

    // 数组迭代器也会依次访问通知期间追加的事件，避免递归派发。
    for (const delivery of this.#pending) {
      for (const listener of delivery.listeners) void notify(listener, delivery.event);
    }
    this.#pending.length = 0;
  }

  clear(): void {
    this.#listeners.clear();
  }
}
