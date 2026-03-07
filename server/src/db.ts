// Repository façade preserving the single `db.js` import boundary for routes, sessionStore, and tests.
export { db, migrateLegacyLlmConfigs } from './db/connection.js';
export { findUserByEmail, findUserById, insertUser } from './db/userRepository.js';
export {
  getLlmProfiles,
  getLlmProfileById,
  getActiveLlmProfile,
  replaceLlmProfiles,
} from './db/profileRepository.js';
export {
  listChatSessions,
  getChatSession,
  createChatSession,
  updateChatSession,
  deleteChatSession,
  clearChatSessions,
  getChatMessagesPaged,
  getAllChatMessages,
  upsertChatMessage,
  deleteChatMessage,
  deleteChatMessagesByIds,
  editChatMessageAndTruncate,
  searchChatSessions,
  importChatSessions,
  type CreateSessionInput,
  type UpdateSessionInput,
} from './db/chatRepository.js';
