import request from './config';
import { WEBUI_API_BASE_URL, USE_LOCAL_DATA } from '../constants';

export interface ModelListEntry {
  id?: string;
  name?: string;
  [key: string]: unknown;
}

export interface GetModelsPayload {
  data?: ModelListEntry[];
}

const LOCAL_MODELS: GetModelsPayload = { data: [] };

export const getModels = (profileId = '') => {
  if (USE_LOCAL_DATA) {
    return Promise.resolve({ data: LOCAL_MODELS, status: 200, statusText: 'OK' });
  }
  return request.get<GetModelsPayload>(`${WEBUI_API_BASE_URL}/llm/models`, {
    params: profileId ? { profileId } : undefined,
  });
};
