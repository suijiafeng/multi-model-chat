import { normalizeCompat } from '../../../shared/llmProtocol.js';
import {
  isRecord,
  isServerProviderType,
  type LlmProfileRecord,
  type LlmProfileRow,
  type PreparedLlmProfile,
} from '../types.js';
import { db, parseJsonObject, parseStringArray } from './connection.js';

const mapProfileRow = (row: LlmProfileRow | undefined): LlmProfileRecord | null => {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    provider: isServerProviderType(row.provider) ? row.provider : 'custom',
    api_url: row.api_url,
    api_key_encrypted: row.api_key_encrypted,
    models: parseStringArray(row.models_json),
    enabledModels: parseStringArray(row.enabled_models_json),
    model: row.model,
    compat: normalizeCompat(parseJsonObject(row.compat_json)),
    isActive: Boolean(row.is_active),
    updatedAt: row.updated_at,
  };
};

export const getLlmProfiles = (userId: string): LlmProfileRecord[] =>
  (db.prepare('SELECT * FROM llm_profiles WHERE user_id = ? ORDER BY rowid ASC').all(userId) as LlmProfileRow[])
    .map(mapProfileRow)
    .filter((p): p is LlmProfileRecord => p !== null);

export const getLlmProfileById = (userId: string, profileId: string): LlmProfileRecord | null =>
  mapProfileRow(
    db.prepare('SELECT * FROM llm_profiles WHERE user_id = ? AND id = ?').get(userId, profileId) as
      | LlmProfileRow
      | undefined
  );

export const getActiveLlmProfile = (userId: string): LlmProfileRecord | null =>
  mapProfileRow(
    db
      .prepare('SELECT * FROM llm_profiles WHERE user_id = ? ORDER BY is_active DESC, rowid ASC LIMIT 1')
      .get(userId) as LlmProfileRow | undefined
  );

export const replaceLlmProfiles = db.transaction((userId: string, profiles: PreparedLlmProfile[]): void => {
  db.prepare('DELETE FROM llm_profiles WHERE user_id = ?').run(userId);
  const insert = db.prepare(
    `INSERT INTO llm_profiles (
       id, user_id, name, provider, api_url, api_key_encrypted,
       models_json, enabled_models_json, model, compat_json, is_active, updated_at
     ) VALUES (
       @id, @userId, @name, @provider, @apiUrl, @apiKeyEncrypted,
       @modelsJson, @enabledModelsJson, @model, @compatJson, @isActive, @updatedAt
     )`
  );
  const now = new Date().toISOString();
  for (const p of profiles) {
    insert.run({
      id: p.id,
      userId,
      name: p.name || '',
      provider: p.provider || 'custom',
      apiUrl: p.apiUrl || '',
      apiKeyEncrypted: p.apiKeyEncrypted || '',
      modelsJson: JSON.stringify(p.models || []),
      enabledModelsJson: JSON.stringify(p.enabledModels || []),
      model: p.model || '',
      compatJson: JSON.stringify(isRecord(p.compat) ? p.compat : {}),
      isActive: p.isActive ? 1 : 0,
      updatedAt: now,
    });
  }
});
