import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { BackendProvider } from './backend';
import { getConfig } from '../../store/llmConfig';
import { handleSessionExpired } from '../../utils/session';
import { classifyError } from '../../utils/errorDisplay';

vi.mock('../../store/llmConfig', () => ({ getConfig: vi.fn() }));
vi.mock('../../utils/session', () => ({ handleSessionExpired: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('BackendProvider', () => {
  it('respects an explicit server default while allowing an omitted profile to use current settings', async () => {
    (getConfig as unknown as Mock).mockReturnValue({ backendActiveProfileId: 'new-profile' });
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response('data: [DONE]\n\n'));
    vi.stubGlobal('fetch', fetchMock);
    const provider = new BackendProvider();
    await provider.complete({ messages: [], profileId: '' }, vi.fn());
    expect(getConfig).not.toHaveBeenCalled();
    await provider.complete({ messages: [] }, vi.fn());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).not.toHaveProperty('profileId');
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body)).profileId).toBe('new-profile');
  });

  it('keeps the application session when the upstream service rejects its API key', async () => {
    const body = JSON.stringify({ code: 'UPSTREAM_AUTH_FAILED' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 502 })));
    const request = new BackendProvider().complete({ messages: [], profileId: 'p' }, vi.fn());
    await expect(request).rejects.toMatchObject({
      code: 'UPSTREAM_AUTH_FAILED',
      message: expect.stringContaining('模型服务鉴权失败'),
    });
    const error = await request.catch((reason) => reason);
    expect(classifyError(error.message).category).toBe('auth');
    expect(handleSessionExpired).not.toHaveBeenCalled();
  });

  it('still expires the application session for a real 401', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401 })));
    await expect(
      new BackendProvider().complete({ messages: [], profileId: 'p' }, vi.fn())
    ).rejects.toThrow('HTTP 401');
    expect(handleSessionExpired).toHaveBeenCalledOnce();
  });
});
