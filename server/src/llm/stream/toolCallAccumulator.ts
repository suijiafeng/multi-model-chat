import { isPlainObject, type ToolCall, type ToolDefinition } from '../../../../shared/llmProtocol.js';
import { ModelStreamError } from '../errors.js';
import type { ToolCallDelta } from '../types.js';

const MAX_CALLS = 32;
const MAX_ARGUMENT_BYTES = 64 * 1024;

interface PartialCall {
  id?: string;
  name?: string;
  text: string;
  bytes: number;
}

const parseArguments = (text: string): ToolCall['arguments'] => {
  try {
    const args: unknown = JSON.parse(text, (_key, value: unknown) => {
      if (typeof value === 'number' && !Number.isFinite(value)) throw new RangeError();
      return value;
    });
    if (isPlainObject(args)) return args;
  } catch {
    // JSON.parse 的原始错误可能包含参数内容。
  }
  throw new ModelStreamError('INVALID_TOOL_ARGUMENTS', '工具参数必须是完整的 JSON 对象');
};

/** 每次模型请求独立使用，分片只表示进度，整批完成后才返回可用的调用。 */
export class ToolCallAccumulator {
  private readonly calls = new Map<number, PartialCall>();
  private readonly names: Set<string>;

  constructor(tools: readonly ToolDefinition[]) {
    this.names = new Set(tools.map((tool) => tool.name));
  }

  get size(): number {
    return this.calls.size;
  }

  push(delta: unknown): ToolCallDelta {
    if (!isPlainObject(delta) || (delta.type !== undefined && delta.type !== 'function')) {
      throw new ModelStreamError('INVALID_TOOL_CALL', '工具调用分片类型无效');
    }
    const { index, id, function: fn } = delta;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= MAX_CALLS) {
      throw new ModelStreamError('INVALID_TOOL_CALL', '工具调用索引无效或超过数量上限');
    }
    if (fn !== undefined && !isPlainObject(fn)) {
      throw new ModelStreamError('INVALID_TOOL_CALL', '工具调用分片格式无效');
    }
    const call: PartialCall = this.calls.get(index) ?? { text: '', bytes: 0 };
    if (id !== undefined) {
      if (typeof id !== 'string' || !id.trim() || (call.id && call.id !== id)) {
        throw new ModelStreamError('INVALID_TOOL_CALL', '工具调用 ID 无效或冲突');
      }
      call.id = id;
    }
    const name = fn?.name;
    if (name !== undefined) {
      if (typeof name !== 'string' || !this.names.has(name) || (call.name && call.name !== name)) {
        throw new ModelStreamError('INVALID_TOOL_CALL', '工具未声明或名称冲突');
      }
      call.name = name;
    }

    const argumentsDelta = fn?.arguments === undefined ? '' : fn.arguments;
    if (typeof argumentsDelta !== 'string') {
      throw new ModelStreamError('INVALID_TOOL_ARGUMENTS', '工具参数分片必须是字符串');
    }
    call.bytes += Buffer.byteLength(argumentsDelta);
    if (call.bytes > MAX_ARGUMENT_BYTES) {
      throw new ModelStreamError('INVALID_TOOL_ARGUMENTS', '工具参数超过大小上限');
    }
    call.text += argumentsDelta;
    this.calls.set(index, call);
    return { type: 'tool_call.delta', index, argumentsDelta };
  }

  finish(): ToolCall[] {
    const ids = new Set<string>();
    const calls: ToolCall[] = [];
    for (let index = 0; index < this.size; index++) {
      const call = this.calls.get(index);
      if (!call?.id || !call.name || ids.has(call.id)) {
        throw new ModelStreamError('INVALID_TOOL_CALL', '工具调用信息缺失或 ID 重复');
      }
      ids.add(call.id);
      calls.push({ id: call.id, name: call.name, arguments: parseArguments(call.text) });
    }
    return calls;
  }
}
