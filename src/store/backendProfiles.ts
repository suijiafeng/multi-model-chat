import { useSyncExternalStore } from 'react';
import { getBackendLlmProfiles } from '../apis/llm';
import { USE_LOCAL_DATA } from '../constants';
import { readServerAuthUserId } from '../utils/session';
import type { LlmProfile } from '../types';

export type BackendProfileEntry = Partial<LlmProfile> & { id: string };

export interface BackendProfilesState {
  userId: string | null;
  profiles: BackendProfileEntry[] | null;
  activeProfileId: string;
  loading: boolean;
  settled: boolean;
  error: unknown;
}

const createEmptyState = (userId: string | null): BackendProfilesState => ({
  userId,
  profiles: null,
  activeProfileId: '',
  loading: false,
  settled: false,
  error: null,
});

const listeners = new Set<() => void>();
let state: BackendProfilesState = createEmptyState(null);
let epoch = 0;
let inFlight: Promise<BackendProfileEntry[] | null> | null = null;
let inFlightUserId: string | null = null;

const emit = (): void => {
  listeners.forEach((listener) => listener());
};

const currentAccountId = (): string | null =>
  USE_LOCAL_DATA ? null : readServerAuthUserId();

const syncAccount = (): string | null => {
  const userId = currentAccountId();
  if (state.userId !== userId) {
    epoch += 1;
    inFlight = null;
    inFlightUserId = null;
    state = createEmptyState(userId);
  }
  return userId;
};

export const getBackendProfilesSnapshot = (): BackendProfilesState => {
  syncAccount();
  return state;
};

export const subscribeBackendProfiles = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useBackendProfiles = (): BackendProfilesState =>
  useSyncExternalStore(subscribeBackendProfiles, getBackendProfilesSnapshot);

export const clearBackendProfilesCache = (): void => {
  epoch += 1;
  inFlight = null;
  inFlightUserId = null;
  state = createEmptyState(currentAccountId());
  emit();
};

export const fetchBackendProfiles = ({ force = false }: { force?: boolean } = {}): Promise<
  BackendProfileEntry[] | null
> => {
  const userId = syncAccount();
  if (!userId) {
    if (!state.settled || state.loading || state.profiles !== null) {
      state = {
        userId: null,
        profiles: null,
        activeProfileId: '',
        loading: false,
        settled: true,
        error: null,
      };
      emit();
    }
    return Promise.resolve(null);
  }

  if (!force && state.settled && !state.error) {
    return Promise.resolve(state.profiles);
  }

  if (!force && inFlight && inFlightUserId === userId) {
    return inFlight;
  }

  const reqEpoch = ++epoch;
  inFlightUserId = userId;
  state = { ...state, userId, loading: true, error: null };
  emit();

  const promise = getBackendLlmProfiles()
    .then((res) => {
      if (reqEpoch !== epoch || currentAccountId() !== userId) return state.profiles;
      const list = Array.isArray(res?.data?.profiles) ? res.data.profiles : [];
      state = {
        userId,
        profiles: list,
        activeProfileId: typeof res?.data?.activeProfileId === 'string' ? res.data.activeProfileId : '',
        loading: false,
        settled: true,
        error: null,
      };
      inFlight = null;
      inFlightUserId = null;
      emit();
      return list;
    })
    .catch((error: unknown) => {
      if (reqEpoch !== epoch || currentAccountId() !== userId) return null;
      state = {
        ...state,
        userId,
        loading: false,
        settled: true,
        error,
      };
      inFlight = null;
      inFlightUserId = null;
      emit();
      return null;
    });

  inFlight = promise;
  return promise;
};

export const refreshBackendProfiles = (): Promise<BackendProfileEntry[] | null> =>
  fetchBackendProfiles({ force: true });
