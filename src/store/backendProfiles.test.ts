import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('../apis/llm', () => ({
  getBackendLlmProfiles: vi.fn(),
}));

import { getBackendLlmProfiles } from '../apis/llm';
import {
  clearBackendProfilesCache,
  fetchBackendProfiles,
  getBackendProfilesSnapshot,
  refreshBackendProfiles,
  subscribeBackendProfiles,
} from './backendProfiles';

const SESSION_KEY = 'auth_session';
const storageMap = new Map<string, string>();

const setSignedInUser = (id: string | null) => {
  if (!id) {
    storageMap.delete(SESSION_KEY);
    return;
  }
  storageMap.set(
    SESSION_KEY,
    JSON.stringify({ id, name: 'Test User', email: `${id}@example.com`, profile_image_url: '' })
  );
};

beforeEach(() => {
  storageMap.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storageMap.set(key, String(value));
    },
    removeItem: (key: string) => {
      storageMap.delete(key);
    },
    clear: () => storageMap.clear(),
  });
});

afterEach(() => {
  setSignedInUser(null);
  clearBackendProfilesCache();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('backendProfiles store', () => {
  it('deduplicates concurrent fetches and notifies subscribers once loaded', async () => {
    setSignedInUser('user-1');
    let resolveReq!: (value: { data: { profiles: Array<{ id: string; name: string }>; activeProfileId: string } }) => void;
    (getBackendLlmProfiles as unknown as Mock).mockReturnValue(
      new Promise((resolve) => {
        resolveReq = resolve;
      })
    );

    const listener = vi.fn();
    const unsub = subscribeBackendProfiles(listener);

    const p1 = fetchBackendProfiles();
    const p2 = fetchBackendProfiles();
    expect(getBackendLlmProfiles).toHaveBeenCalledTimes(1);

    resolveReq({
      data: {
        profiles: [{ id: 'p1', name: 'OpenAI' }],
        activeProfileId: 'p1',
      },
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual([{ id: 'p1', name: 'OpenAI' }]);
    expect(r2).toEqual([{ id: 'p1', name: 'OpenAI' }]);

    const snap = getBackendProfilesSnapshot();
    expect(snap.settled).toBe(true);
    expect(snap.activeProfileId).toBe('p1');
    expect(listener).toHaveBeenCalled();

    // Subsequent non-forced call reuses cache
    await fetchBackendProfiles();
    expect(getBackendLlmProfiles).toHaveBeenCalledTimes(1);

    // Forced refresh hits server again and updates snapshot
    (getBackendLlmProfiles as unknown as Mock).mockResolvedValueOnce({
      data: {
        profiles: [
          { id: 'p1', name: 'OpenAI' },
          { id: 'p2', name: 'Anthropic' },
        ],
        activeProfileId: 'p2',
      },
    });
    await refreshBackendProfiles();
    expect(getBackendLlmProfiles).toHaveBeenCalledTimes(2);
    expect(getBackendProfilesSnapshot().profiles).toHaveLength(2);
    expect(getBackendProfilesSnapshot().activeProfileId).toBe('p2');

    unsub();
  });

  it('isolates cache when switching signed-in accounts', async () => {
    setSignedInUser('user-a');
    (getBackendLlmProfiles as unknown as Mock).mockResolvedValueOnce({
      data: { profiles: [{ id: 'pa', name: 'A' }], activeProfileId: 'pa' },
    });
    await fetchBackendProfiles();
    expect(getBackendProfilesSnapshot().profiles).toEqual([{ id: 'pa', name: 'A' }]);

    setSignedInUser('user-b');
    const snapB = getBackendProfilesSnapshot();
    expect(snapB.userId).toBe('user-b');
    expect(snapB.settled).toBe(false);
    expect(snapB.profiles).toBeNull();
  });
});
