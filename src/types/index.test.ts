import { describe, it, expect } from 'vitest';
import {
  getErrorMessage,
  getErrorStatus,
  isArtifactKind,
  isProviderMode,
  isRecord,
  isStoredAuthSessionLike,
  isStoredProfileLike,
  isStoredSessionUser,
} from './index';

describe('handwritten type guards and error helpers', () => {
  it('validates plain records accurately', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord('str')).toBe(false);
    expect(isRecord(42)).toBe(false);
  });

  it('validates stored session users and auth sessions', () => {
    expect(isStoredSessionUser({ id: 'u1', name: 'Alice', email: 'a@b.c' })).toBe(true);
    expect(isStoredSessionUser({ id: '', name: 'Alice', email: 'a@b.c' })).toBe(false);
    expect(isStoredSessionUser({ id: 'u1', name: 'Alice' })).toBe(false);
    expect(isStoredAuthSessionLike({ id: 'u1' })).toBe(true);
    expect(isStoredAuthSessionLike({ id: '' })).toBe(false);
    expect(isStoredAuthSessionLike(null)).toBe(false);
  });

  it('validates provider modes, profiles, and artifact kinds', () => {
    expect(isProviderMode('demo')).toBe(false);
    expect(isProviderMode('custom')).toBe(true);
    expect(isProviderMode('backend')).toBe(true);
    expect(isProviderMode('openai')).toBe(false);
    expect(isStoredProfileLike({ apiUrl: 'https://api.example.com/v1' })).toBe(true);
    expect(isStoredProfileLike({ apiUrl: 123 })).toBe(false);
    expect(isArtifactKind('html')).toBe(true);
    expect(isArtifactKind('mermaid')).toBe(true);
    expect(isArtifactKind('pdf')).toBe(false);
  });

  it('extracts error message and HTTP status safely from unknown values', () => {
    expect(getErrorMessage(new Error('boom'))).toBe('boom');
    expect(getErrorMessage('raw error')).toBe('raw error');
    expect(getErrorMessage({ message: 'obj error' })).toBe('obj error');
    expect(getErrorMessage({}, 'fallback')).toBe('fallback');
    expect(getErrorMessage(null, 'fallback')).toBe('fallback');

    expect(getErrorStatus({ status: 409 })).toBe(409);
    expect(getErrorStatus({ response: { status: 401 } })).toBe(401);
    expect(getErrorStatus({ response: { status: '401' } })).toBeUndefined();
    expect(getErrorStatus(new Error('nope'))).toBeUndefined();
  });
});
