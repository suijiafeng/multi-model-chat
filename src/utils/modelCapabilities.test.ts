import { describe, it, expect } from 'vitest';
import {
  isLikelyVisionModel,
  isLikelyReasoningModel,
  inferCodeFilename,
} from './modelCapabilities';

describe('modelCapabilities', () => {
  it('detects common vision models', () => {
    expect(isLikelyVisionModel('gpt-4o')).toBe(true);
    expect(isLikelyVisionModel('claude-sonnet-4')).toBe(true);
    expect(isLikelyVisionModel('gemini-2.5-pro')).toBe(true);
    expect(isLikelyVisionModel('qwen2.5-vl-72b')).toBe(true);
    expect(isLikelyVisionModel('doubao-seed-1.6')).toBe(true);
    expect(isLikelyVisionModel('deepseek-chat')).toBe(false);
  });

  it('detects common reasoning models', () => {
    expect(isLikelyReasoningModel('o3-mini')).toBe(true);
    expect(isLikelyReasoningModel('deepseek-r1')).toBe(true);
    expect(isLikelyReasoningModel('deepseek-reasoner')).toBe(true);
    expect(isLikelyReasoningModel('qwq-32b')).toBe(true);
    expect(isLikelyReasoningModel('anthropic/claude-3.7-sonnet')).toBe(true);
    expect(isLikelyReasoningModel('claude-sonnet-4')).toBe(true);
    expect(isLikelyReasoningModel('gemini-2.5-pro')).toBe(true);
    expect(isLikelyReasoningModel('grok-4')).toBe(true);
    expect(isLikelyReasoningModel('glm-5')).toBe(true);
    expect(isLikelyReasoningModel('doubao-seed-1.6')).toBe(true);
    expect(isLikelyReasoningModel('minimax-m1')).toBe(true);
    expect(isLikelyReasoningModel('gpt-4o-mini')).toBe(false);
  });

  it('infers sensible download filenames for code snippets', () => {
    expect(inferCodeFilename('python')).toBe('snippet.py');
    expect(inferCodeFilename('tsx')).toBe('snippet.tsx');
    expect(inferCodeFilename('Dockerfile')).toBe('Dockerfile');
    expect(inferCodeFilename('unknown-lang')).toBe('snippet.txt');
    expect(inferCodeFilename('')).toBe('snippet.txt');
  });
});
