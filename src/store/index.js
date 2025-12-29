import { useSyncExternalStore } from 'react';

let userProfile = null;
const listeners = new Set();

const notify = () => {
  listeners.forEach((fn) => fn());
};

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const getSnapshot = () => userProfile;

export const userStore = {
  get userProfile() {
    return userProfile;
  },
  setUser(userData) {
    userProfile = userData;
    notify();
  },
  clearUser() {
    userProfile = null;
    notify();
  },
};

export const useUserProfile = () => useSyncExternalStore(subscribe, getSnapshot);
