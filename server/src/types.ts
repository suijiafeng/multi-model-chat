import 'express-session';
import type { CompatConfig } from '../../shared/llmProtocol.js';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
  }
}

export interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  profile_image_url: string;
  disabled?: number;
  created_at: string;
  updated_at?: string;
}

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  profile_image_url: string;
  disabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  profile_image_url: string;
}

export type ServerProviderType = 'custom' | 'ollama' | 'anthropic';

export interface LlmProfileRow {
  id: string;
  user_id: string;
  name: string;
  provider: string;
  api_url: string;
  api_key_encrypted: string;
  models_json: string;
  enabled_models_json: string;
  model: string;
  compat_json: string;
  is_active: number;
  updated_at: string;
}

export interface LlmProfileRecord {
  id: string;
  userId: string;
  name: string;
  provider: ServerProviderType;
  api_url: string;
  api_key_encrypted: string;
  models: string[];
  enabledModels: string[];
  model: string;
  compat: CompatConfig;
  isActive: boolean;
  updatedAt: string;
}

export interface PreparedLlmProfile {
  id: string;
  name: string;
  provider: ServerProviderType;
  apiUrl: string;
  apiKeyEncrypted: string;
  models: string[];
  enabledModels: string[];
  model: string;
  compat: CompatConfig;
  isActive: boolean;
}

export interface ChatSessionRow {
  id: string;
  user_id: string;
  title: string;
  model: string;
  pinned: number;
  system_prompt: string;
  context_summary: string;
  compressed_until_id: string;
  compressed_count: number;
  context_revision: number;
  created_at: string;
  updated_at: string;
}

export interface ChatSessionRecord {
  id: string;
  title: string;
  model: string;
  pinned: boolean;
  systemPrompt: string;
  contextSummary: string;
  compressedUntilId: string;
  compressedCount: number;
  contextRevision: number;
  createdAt: string;
  updatedAt: string;
  matchSnippet?: string;
}

export interface ChatMessageRow {
  id: string;
  session_id: string;
  user_id: string;
  is_user: number;
  payload_json: string;
  timestamp: string;
}

export interface ChatMessageRecord {
  id: string;
  sessionId: string;
  isUser: boolean;
  timestamp: string;
  [key: string]: unknown;
}

export interface ConflictResult {
  conflict: true;
}

export const isConflictResult = (value: unknown): value is ConflictResult =>
  value !== null &&
  typeof value === 'object' &&
  'conflict' in value &&
  (value as ConflictResult).conflict === true;

export const isServerProviderType = (value: unknown): value is ServerProviderType =>
  value === 'custom' || value === 'ollama' || value === 'anthropic';

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
