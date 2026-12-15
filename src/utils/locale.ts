import { BotConversation } from '../types/context';

/**
 * Helper to determine the locale from session.
 * IMPORTANT: Inside conversations, we must use conversation.external() to access the session.
 */
export async function getLocaleFromConversation(conversation: BotConversation): Promise<string> {
  return conversation.external((ctx) => ctx.session?.__language_code || 'uz');
}
