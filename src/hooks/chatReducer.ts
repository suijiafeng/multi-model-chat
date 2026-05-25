import { buildHistoricalUserContent, buildUserContent } from '../utils/attachments';
import i18n from '../locales/i18n';
import type { ChatMessage, ConversationMessage, ImageAttachment, TokenUsage } from '../types';
import {
  popVersionAndRestore,
  pushNewMessageVersion,
  selectMessageVersion,
  syncActiveVersion,
} from './chatVersions';

export type MessagesAction =
  | { type: 'SET_MESSAGES'; payload: ChatMessage[] }
  | { type: 'ADD_MESSAGE'; payload: ChatMessage }
  | { type: 'PREPEND_MESSAGES'; payload: ChatMessage[] }
  | { type: 'UPDATE_MESSAGE'; id: string; payload: string }
  | { type: 'UPDATE_REASONING'; id: string; payload: string }
  | { type: 'APPEND_IMAGES'; id: string; payload: ImageAttachment[] }
  | { type: 'APPEND_ERROR'; id: string; payload: string }
  | { type: 'SET_TEXT'; id: string; payload: string; model?: string }
  | { type: 'PUSH_VERSION'; id: string; model?: string }
  | { type: 'SELECT_VERSION'; id: string; index: number }
  | { type: 'POP_VERSION'; id: string; restoreIndex?: number | null }
  | { type: 'SET_META'; id: string; payload: Partial<ChatMessage> }
  | { type: 'SET_USAGE'; id: string; payload: TokenUsage }
  | { type: 'REMOVE_MESSAGE'; id: string }
  | { type: 'TRUNCATE_AFTER'; id: string }
  | { type: 'CLEAR_HISTORY' };

export const messagesReducer = (state: ChatMessage[], action: MessagesAction): ChatMessage[] => {
  switch (action.type) {
    case 'SET_MESSAGES':
      return action.payload;
    case 'ADD_MESSAGE':
      return [...state, action.payload];
    case 'PREPEND_MESSAGES':
      return [...action.payload, ...state];
    case 'UPDATE_MESSAGE':
      return state.map((msg) =>
        msg.id === action.id ? syncActiveVersion({ ...msg, text: msg.text + action.payload }) : msg
      );
    case 'UPDATE_REASONING':
      return state.map((msg) =>
        msg.id === action.id
          ? syncActiveVersion({ ...msg, reasoning: `${msg.reasoning || ''}${action.payload}` })
          : msg
      );
    case 'APPEND_IMAGES':
      return state.map((msg) =>
        msg.id === action.id
          ? syncActiveVersion({ ...msg, images: [...(msg.images || []), ...action.payload] })
          : msg
      );
    case 'APPEND_ERROR':
      return state.map((msg) =>
        msg.id === action.id
          ? syncActiveVersion({
              ...msg,
              errorMessage: msg.errorMessage
                ? `${msg.errorMessage}\n${action.payload}`
                : action.payload,
              isError: true,
            })
          : msg
      );
    case 'SET_TEXT':
      return state.map((msg) => {
        if (msg.id !== action.id) return msg;
        const next: ChatMessage = {
          ...msg,
          text: action.payload,
          isError: false,
          ...(msg.isUser
            ? {}
            : {
                errorMessage: '',
                reasoning: '',
                thinkingMs: null,
                usage: null,
                interrupted: false,
                ...(action.model !== undefined ? { model: action.model } : {}),
              }),
        };
        return msg.isUser ? next : syncActiveVersion(next);
      });
    case 'PUSH_VERSION':
      return state.map((msg) =>
        msg.id === action.id ? pushNewMessageVersion(msg, action.model) : msg
      );
    case 'SELECT_VERSION':
      return state.map((msg) =>
        msg.id === action.id ? selectMessageVersion(msg, action.index) : msg
      );
    case 'POP_VERSION':
      return state.map((msg) =>
        msg.id === action.id ? popVersionAndRestore(msg, action.restoreIndex ?? null) : msg
      );
    case 'SET_META':
      return state.map((msg) =>
        msg.id === action.id ? syncActiveVersion({ ...msg, ...action.payload }) : msg
      );
    case 'SET_USAGE':
      return state.map((msg) =>
        msg.id === action.id ? syncActiveVersion({ ...msg, usage: action.payload }) : msg
      );
    case 'REMOVE_MESSAGE':
      return state.filter((msg) => msg.id !== action.id);
    case 'TRUNCATE_AFTER': {
      const idx = state.findIndex((msg) => msg.id === action.id);
      return idx === -1 ? state : state.slice(0, idx + 1);
    }
    case 'CLEAR_HISTORY':
      return [];
    default:
      return state;
  }
};

export const RECENT_FULL_MEDIA_USER_TURNS = 2;

export interface ToConversationOptions {
  stripImages?: boolean;
  keepLatestUserImages?: boolean;
}

export const toConversation = (
  msgs: ChatMessage[] | null | undefined,
  { stripImages = false, keepLatestUserImages = false }: ToConversationOptions = {}
): ConversationMessage[] => {
  const valid = (msgs || []).filter((msg) => msg && !msg.isError);
  let totalUserTurns = 0;
  for (const msg of valid) {
    if (msg.isUser) totalUserTurns += 1;
  }
  let seenUserTurns = 0;
  return valid
    .map<ConversationMessage>((msg) => {
      if (!msg.isUser) return { role: 'assistant', content: msg.text };
      seenUserTurns += 1;
      const keepFullMedia = totalUserTurns - seenUserTurns < RECENT_FULL_MEDIA_USER_TURNS;
      const isLatestUserTurn = seenUserTurns === totalUserTurns;
      const includeImages = !stripImages || (keepLatestUserImages && isLatestUserTurn);
      return {
        role: 'user',
        content: keepFullMedia
          ? buildUserContent(msg.text, msg.images, msg.attachments, { includeImages })
          : buildHistoricalUserContent(msg.text, msg.images, msg.attachments),
      };
    })
    .filter((msg) =>
      typeof msg.content === 'string'
        ? msg.content.trim().length > 0
        : Array.isArray(msg.content) && msg.content.length > 0
    );
};

export const buildContinueConversation = (
  msgs: ChatMessage[],
  continuePrompt: string = i18n.t('continuePrompt'),
  options?: ToConversationOptions
): ConversationMessage[] => {
  const conversation = toConversation(msgs, options);
  if (conversation.at(-1)?.role === 'assistant' && continuePrompt?.trim()) {
    return [...conversation, { role: 'user', content: continuePrompt.trim() }];
  }
  return conversation;
};

export const withSystemPrompt = (
  conversation: ConversationMessage[],
  systemPrompt?: string
): ConversationMessage[] => {
  const trimmed = (systemPrompt || '').trim();
  if (!trimmed) return conversation;
  return [{ role: 'system', content: trimmed }, ...conversation];
};

export const isStaleSessionRequest = ({
  cancelled = false,
  currentVersion,
  requestVersion,
  currentSessionId,
  requestSessionId,
}: {
  cancelled?: boolean;
  currentVersion: number;
  requestVersion: number;
  currentSessionId: string | undefined;
  requestSessionId: string | undefined;
}): boolean =>
  cancelled || currentVersion !== requestVersion || currentSessionId !== requestSessionId;
