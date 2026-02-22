import { useSyncExternalStore } from 'react';
import type { UserProfile } from '../types';

let userProfile: UserProfile | null = null;
const listeners = new Set<() => void>();

const notify = (): void => {
  listeners.forEach((fn) => fn());
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getSnapshot = (): UserProfile | null => userProfile;

export const userStore = {
  get userProfile(): UserProfile | null {
    return userProfile;
  },
  setUser(userData: UserProfile | null): void {
    userProfile = userData;
    notify();
  },
  clearUser(): void {
    userProfile = null;
    notify();
  },
};

export const useUserProfile = (): UserProfile | null => useSyncExternalStore(subscribe, getSnapshot);
