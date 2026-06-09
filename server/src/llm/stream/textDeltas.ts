import type { ModelEvent } from '../types.js';

type TextEvent = Extract<ModelEvent, { text: string }>;
type Channel = TextEvent['type'];

/** 正文和思考各自保留可能是密钥前缀的尾部，下一帧确认后再输出。 */
export class TextDeltas {
  private readonly pending = new Map<Channel, string>();
  private readonly secret: string;

  constructor(apiKey: string) {
    this.secret = apiKey.trim();
  }

  *push(type: Channel, text: string): Generator<TextEvent> {
    if (!this.secret) {
      yield { type, text };
      return;
    }
    const value = (this.pending.get(type) ?? '') + text;
    this.pending.delete(type);
    const last = value.lastIndexOf(this.secret);
    const start = Math.max(last < 0 ? 0 : last + this.secret.length, value.length - this.secret.length + 1);
    let cut = value.indexOf(this.secret[0], start);
    while (cut !== -1 && !this.secret.startsWith(value.slice(cut))) {
      cut = value.indexOf(this.secret[0], cut + 1);
    }
    if (cut !== -1) this.pending.set(type, value.slice(cut));
    const visible = cut === -1 ? value : value.slice(0, cut);
    if (visible) yield { type, text: visible.replaceAll(this.secret, '[REDACTED]') };
  }

  *flush(): Generator<TextEvent> {
    for (const [type, text] of this.pending) yield { type, text };
    this.pending.clear();
  }
}
