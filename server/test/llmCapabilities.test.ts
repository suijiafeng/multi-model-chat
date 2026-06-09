import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveModelCapabilities, resolveModelProtocol } from '../src/llm/capabilities.js';

test('客户端协议优先使用显式配置，否则按普通聊天的服务商和地址规则识别', () => {
  const config = { apiUrl: 'https://gateway.example/v1', apiKey: '' };
  assert.equal(resolveModelProtocol(config), 'openai');
  assert.equal(resolveModelProtocol({ ...config, provider: 'anthropic' }), 'anthropic');
  assert.equal(resolveModelProtocol({ ...config, apiUrl: 'https://api.anthropic.com' }), 'anthropic');
  assert.equal(resolveModelProtocol({ ...config, provider: 'ollama' }), 'ollama');
  const local = { ...config, apiUrl: 'http://localhost:11434/v1' };
  assert.equal(resolveModelProtocol(local), 'ollama');
  assert.equal(resolveModelProtocol({ ...local, protocol: 'openai' }), 'openai');
});

test('兼容网关默认只确认流式协议，模型能力覆盖仅对本次判断生效', () => {
  const overrides = { tools: 'unsupported', parallelTools: 'supported', vision: 'supported' } as const;
  const capabilities = resolveModelCapabilities('openai', 'custom', overrides);
  assert.equal(capabilities.tools, 'unsupported');
  assert.equal(capabilities.parallelTools, 'unsupported');
  assert.equal(capabilities.vision, 'supported');
  assert.deepEqual(resolveModelCapabilities('openai', 'custom'), {
    streaming: 'supported',
    tools: 'unknown',
    parallelTools: 'unknown',
    vision: 'unknown',
    reasoning: 'unknown',
  });
});

test('未适配的协议和非文本输出模型不能通过能力配置强制启用', () => {
  const cases = [
    ['anthropic', 'claude'],
    ['ollama', 'llama'],
    ['openai', 'text-embedding-3-small'],
    ['openai', 'gpt-image-1'],
    ['openai', 'gemini-2.5-flash-image'],
    ['openai', '  '],
  ] as const;
  for (const [protocol, model] of cases) {
    const caps = resolveModelCapabilities(protocol, model, { tools: 'supported', streaming: 'supported' });
    assert.ok(Object.values(caps).every((value) => value === 'unsupported'), model);
  }
});
