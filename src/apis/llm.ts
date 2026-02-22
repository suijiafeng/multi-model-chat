import request from './config';
import { WEBUI_API_BASE_URL } from '../constants';
import type { CompatConfig, LlmProfile, ProfileProviderType } from '../types';

export interface BackendLlmProfilesResponse {
  profiles?: Array<Partial<LlmProfile> & { id: string }>;
  activeProfileId?: string;
}

export interface TestBackendLlmPayload {
  apiUrl: string;
  apiKey?: string;
  clearApiKey?: boolean;
  model?: string;
  provider?: ProfileProviderType | string;
  profileId?: string;
  compat?: CompatConfig;
}

export interface TestBackendLlmResponse {
  data?: Array<{ id?: string }>;
  modelOk?: boolean;
  elapsedMs?: number;
}

export const getBackendLlmProfiles = () =>
  request.get<BackendLlmProfilesResponse>(`${WEBUI_API_BASE_URL}/llm/profiles`);

export const saveBackendLlmProfiles = ({
  profiles,
  activeProfileId,
}: {
  profiles: LlmProfile[];
  activeProfileId: string;
}) =>
  request.put<BackendLlmProfilesResponse>(`${WEBUI_API_BASE_URL}/llm/profiles`, {
    profiles,
    activeProfileId,
  });

export const testBackendLlmConfig = ({
  apiUrl,
  apiKey,
  clearApiKey,
  model,
  provider,
  profileId,
  compat,
}: TestBackendLlmPayload) =>
  request.post<TestBackendLlmResponse>(`${WEBUI_API_BASE_URL}/llm/models/test`, {
    apiUrl,
    apiKey,
    clearApiKey,
    model,
    provider,
    profileId,
    compat,
  });
