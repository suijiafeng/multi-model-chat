import { buildOpenAiChatBody } from './builders.js';
import { isPlainObject } from './compat.js';
import type { ModelMessage, ToolOptions } from './toolTypes.js';

type ToolChatRequest = Omit<NonNullable<Parameters<typeof buildOpenAiChatBody>[0]>, 'messages'> &
  ToolOptions & { messages: readonly ModelMessage[] };

const validateName = (name: string): void => {
  if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(name)) {
    throw new TypeError('工具名称无效');
  }
};

const encodeArguments = (args: unknown): string => {
  if (!isPlainObject(args)) throw new TypeError('工具参数必须是 JSON 对象');
  try {
    // JSON.stringify 默认会静默丢弃 undefined 等值，导致回传的参数与实际调用不一致。
    const json = JSON.stringify(args, (_, value: unknown) => {
      if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
      if (Number.isFinite(value) || Array.isArray(value)) return value;
      if (isPlainObject(value)) {
        const prototype = Object.getPrototypeOf(value);
        if (prototype === null || prototype === Object.prototype) return value;
      }
      throw new TypeError();
    });
    if (!json.startsWith('{')) throw new TypeError();
    return json;
  } catch {
    throw new TypeError('工具参数无法序列化为 JSON 对象');
  }
};

const toOpenAiMessages = (messages: readonly ModelMessage[]) => {
  const seen = new Set<string>();
  const pending = new Set<string>();
  const converted = messages.map((message) => {
    const { role, content } = message;
    if (role === 'tool') {
      if (!pending.delete(message.toolCallId)) throw new TypeError('工具结果缺少对应调用或已重复返回');
      return {
        role,
        tool_call_id: message.toolCallId,
        content: message.isError ? JSON.stringify({ error: content }) : content,
      };
    }
    if (pending.size) throw new TypeError('工具结果未全部返回，不能插入其他消息');
    if (role !== 'assistant' || !message.toolCalls) return { role, content };
    if (!message.toolCalls.length) throw new TypeError('工具调用列表不能为空');

    const calls = message.toolCalls.map(({ id, name, arguments: args }) => {
      if (typeof id !== 'string' || !id.trim() || seen.has(id)) throw new TypeError('工具调用 ID 为空或重复');
      validateName(name);
      seen.add(id);
      pending.add(id);
      return { id, type: 'function', function: { name, arguments: encodeArguments(args) } };
    });
    return { role, content: content ?? null, tool_calls: calls };
  });
  if (pending.size) throw new TypeError('工具调用缺少执行结果');
  return converted;
};

export const buildOpenAiToolChatBody = ({
  messages,
  tools = [],
  toolChoice,
  parallelToolCalls,
  ...options
}: ToolChatRequest): Record<string, unknown> => {
  const names = new Set<string>();
  const definitions = tools.map(({ name, description, parameters }) => {
    validateName(name);
    if (names.has(name)) throw new TypeError('工具名称重复');
    if (parameters?.type !== 'object') throw new TypeError('工具参数 Schema 必须以对象为根');
    names.add(name);
    return { type: 'function', function: { name, description, parameters } };
  });
  if (toolChoice === 'required' && !tools.length) throw new TypeError('强制调用时必须提供工具');
  if (typeof toolChoice === 'object' && !names.has(toolChoice.name)) {
    throw new TypeError('指定的工具未定义');
  }

  // 复用现有参数适配，历史调用独立转换，允许后续轮次收窄可用工具。
  const body = buildOpenAiChatBody(options);
  body.messages = toOpenAiMessages(messages);
  if (!tools.length) return body;
  body.tools = definitions;
  if (toolChoice !== undefined) {
    body.tool_choice = typeof toolChoice === 'string'
      ? toolChoice
      : { type: 'function', function: { name: toolChoice.name } };
  }
  if (parallelToolCalls !== undefined) body.parallel_tool_calls = parallelToolCalls;
  return body;
};
