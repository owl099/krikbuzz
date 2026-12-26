/** One chat message, the same over /ws, from GET and from POST. Never carries an email. */
export interface ChatMessage {
  type: 'chat';
  id: string;
  userId: string;
  name: string;
  text: string;
  ts: string;
}

export const CHAT_MAX_LENGTH = 300;
export const CHAT_REFUSED = 'Not sent. This reads as abuse. Go after the shot, not the player.';
