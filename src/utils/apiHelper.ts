import axios, { type AxiosInstance, type AxiosError } from 'axios';
import { handleSessionExpired } from './session';
import { isRecord } from '../types';

export const createApiInstance = (baseURL: string, timeout?: number): AxiosInstance => {
  const api = axios.create({
    baseURL,
    timeout,
    withCredentials: true,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  });

  api.interceptors.response.use(
    (response) => response,
    (error: AxiosError) => {
      const data: unknown = error.response?.data;
      const serverMessage =
        isRecord(data) && typeof data.message === 'string'
          ? data.message
          : isRecord(data) && typeof data.detail === 'string'
          ? data.detail
          : '';
      if (serverMessage) {
        error.message = serverMessage;
      } else if (error.code === 'ECONNABORTED') {
        error.message = '请求超时，请检查网络后重试';
      } else if (error.request && !error.response) {
        error.message = '无法连接服务器，请检查网络或稍后重试';
      }

      if (error.response) {
        const url = error.config?.url || '';
        if (error.response.status === 401 && !url.includes('/auths/')) {
          handleSessionExpired();
        }
      } else if (error.request) {
        console.error('Request error:', error.request);
      } else {
        console.error('Error:', error.message);
      }
      return Promise.reject(error);
    }
  );

  return api;
};
