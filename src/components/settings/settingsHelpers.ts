import { normalizeCompat } from '../../../shared/llmProtocol';
import { getErrorMessage, isRecord, type LlmProfile, type ProfileProviderType, type ReasoningEffort } from '../../types';

export interface SnapshotInput {
  provider: string;
  contextTokens: number;
  autoCompress: boolean;
  compressThreshold: number;
  think: boolean;
  temperature: number | null;
  topP: number | null;
  maxTokens: number | null;
  reasoningEffort: ReasoningEffort;
  selectedId: string;
  profiles: LlmProfile[];
  backendActiveId: string;
  backendProfiles: LlmProfile[];
}

export const snapshotOf = ({
  provider,
  contextTokens,
  autoCompress,
  compressThreshold,
  think,
  temperature,
  topP,
  maxTokens,
  reasoningEffort,
  selectedId,
  profiles,
  backendActiveId,
  backendProfiles,
}: SnapshotInput): string =>
  JSON.stringify({
    provider,
    contextTokens,
    autoCompress,
    compressThreshold,
    think,
    temperature,
    topP,
    maxTokens,
    reasoningEffort,
    selectedId,
    profiles: (profiles || []).map((p) => ({
      id: p.id,
      name: p.name,
      provider: p.provider || '',
      apiFormat: p.apiFormat || '',
      compat: normalizeCompat(p.compat),
      apiUrl: p.apiUrl,
      apiKey: p.apiKey,
      clearApiKey: Boolean(p.clearApiKey),
      models: p.models,
      enabledModels: p.enabledModels,
    })),
    backend: {
      backendActiveId,
      backendProfiles: (backendProfiles || []).map((p) => ({
        id: p.id,
        name: p.name,
        provider: p.provider,
        compat: normalizeCompat(p.compat),
        apiUrl: p.apiUrl,
        apiKey: p.apiKey,
        clearApiKey: Boolean(p.clearApiKey),
        models: p.models,
        enabledModels: p.enabledModels,
        model: p.model,
      })),
    },
  });

let customSeq = 0;
export const newCustomId = (): string => `custom-${Date.now()}-${customSeq++}`;
export const newHostedId = (): string => `hosted-${Date.now()}-${customSeq++}`;

export const normalizeVendorUrl = (url: string, stripV1 = false): string => {
  const clean = String(url || '').trim().replace(/\/+$/, '').toLowerCase();
  return stripV1 ? clean.replace(/\/v1$/, '') : clean;
};

export const toProfileProvider = (value: unknown): ProfileProviderType =>
  value === 'custom' || value === 'ollama' || value === 'anthropic' ? value : 'custom';

export const getResponseErrorDetail = (error: unknown, fallback: string): string => {
  if (isRecord(error) && isRecord(error.response) && isRecord(error.response.data)) {
    if (typeof error.response.data.message === 'string' && error.response.data.message) {
      return error.response.data.message;
    }
  }
  return getErrorMessage(error, fallback);
};

export const getResponseErrorCode = (error: unknown): string | undefined => {
  if (isRecord(error) && isRecord(error.response) && isRecord(error.response.data)) {
    if (typeof error.response.data.code === 'string') return error.response.data.code;
  }
  return undefined;
};
