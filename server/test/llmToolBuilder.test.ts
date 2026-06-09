import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenAiChatBody,
  buildOpenAiToolChatBody,
  type ModelMessage,
  type ToolCall,
  type ToolDefinition,
} from '../../shared/llmProtocol.js';

const read: ToolDefinition = {
  name: 'read',
  description: '读取文件',
  parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
};
const call: ToolCall = { id: 'a', name: 'read', arguments: { path: '说明.md' } };
const request = { role: 'assistant', toolCalls: [call] } as const;
const result = { role: 'tool', toolCallId: 'a', content: '文件内容' } as const;

test('未声明工具时沿用普通聊天的图文、思考和采样设置', () => {
  const messages = [
    { role: 'system', content: '简短回答' },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/i' } }] },
    { role: 'assistant', content: '一张图片' },
  ] satisfies ModelMessage[];
  const input = {
    model: 'custom',
    messages,
    think: true,
    compat: { thinkingFormat: 'enable_thinking' as const, streamUsage: true },
    options: { temperature: 0, maxTokens: 128 },
  };
  const expected = buildOpenAiChatBody(input);
  assert.deepEqual(buildOpenAiToolChatBody(input), expected);
  assert.deepEqual(buildOpenAiToolChatBody({ ...input, tools: [], parallelToolCalls: false }), expected);
});

test('工具声明、具名选择及禁用并行转换为 Chat Completions 字段', () => {
  const input = { model: 'custom', messages: [{ role: 'user', content: '查看文件' }], tools: [read] } as const;
  assert.deepEqual(buildOpenAiToolChatBody({ ...input, toolChoice: { name: 'read' }, parallelToolCalls: false }), {
    model: 'custom',
    messages: input.messages,
    stream: true,
    tools: [{ type: 'function', function: read }],
    tool_choice: { type: 'function', function: { name: 'read' } },
    parallel_tool_calls: false,
  });
  for (const toolChoice of ['auto', 'none', 'required'] as const) {
    assert.equal(buildOpenAiToolChatBody({ ...input, toolChoice }).tool_choice, toolChoice);
  }
});

test('多调用可逆序回传，保留正文、调用 ID 和失败结果，历史工具无需重新声明', () => {
  const body = buildOpenAiToolChatBody({
    messages: [
      {
        role: 'assistant',
        content: '读取两个文件',
        toolCalls: [call, { id: 'b', name: 'read', arguments: { path: 'b.md' } }],
      },
      { role: 'tool', toolCallId: 'b', content: '文件不存在', isError: true },
      result,
    ],
  });
  assert.deepEqual(body.messages, [
    {
      role: 'assistant',
      content: '读取两个文件',
      tool_calls: [
        { id: 'a', type: 'function', function: { name: 'read', arguments: '{"path":"说明.md"}' } },
        { id: 'b', type: 'function', function: { name: 'read', arguments: '{"path":"b.md"}' } },
      ],
    },
    { role: 'tool', tool_call_id: 'b', content: '{"error":"文件不存在"}' },
    { role: 'tool', tool_call_id: 'a', content: '文件内容' },
  ]);
  assert.ok(!('tools' in body));
});

test('仅有工具调用的助手消息使用 null 正文', () => {
  const body = buildOpenAiToolChatBody({ messages: [request, result] });
  const [assistant] = body.messages as Array<{ content: unknown }>;
  assert.equal(assistant.content, null);
});

test('拒绝非法名称、重复定义和不可用的工具选择', () => {
  assert.throws(() => buildOpenAiToolChatBody({ messages: [], tools: [{ ...read, name: 'bad name' }] }));
  assert.throws(() => buildOpenAiToolChatBody({ messages: [], tools: [read, read] }));
  assert.throws(() => buildOpenAiToolChatBody({ messages: [], tools: [read], toolChoice: { name: 'write' } }));
  assert.throws(() => buildOpenAiToolChatBody({ messages: [], toolChoice: 'required' }));
});

test('拒绝非对象或无法序列化的参数', () => {
  for (const args of [null, [], { value: 1n }, { value: undefined }, { value: NaN }]) {
    const invalid = { ...call, arguments: args as ToolCall['arguments'] };
    const messages: ModelMessage[] = [{ role: 'assistant', toolCalls: [invalid] }, result];
    assert.throws(() => buildOpenAiToolChatBody({ messages }));
  }
});

test('调用与结果必须逐一匹配，未完成时不得插入其他消息', () => {
  const invalid: Record<string, ModelMessage[]> = {
    空调用ID: [{ role: 'assistant', toolCalls: [{ ...call, id: '' }] }, { ...result, toolCallId: '' }],
    重复调用ID: [{ role: 'assistant', toolCalls: [call, call] }, result],
    未发起调用: [result],
    结果ID错误: [request, { ...result, toolCallId: 'b' }],
    缺少结果: [request],
    重复结果: [request, result, result],
    用户消息打断: [request, { role: 'user', content: '继续' }, result],
  };
  for (const [label, messages] of Object.entries(invalid)) {
    assert.throws(() => buildOpenAiToolChatBody({ messages }), label);
  }
});
