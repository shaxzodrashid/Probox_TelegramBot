import { Bot } from 'grammy';
import { config } from './config';
import type { BotContext } from './types/context';

// Send-only services share the Telegram client without importing every route.
export const bot = new Bot<BotContext>(config.BOT_TOKEN);

const htmlMethods = new Set([
  'sendMessage',
  'sendPhoto',
  'sendVideo',
  'sendAnimation',
  'sendAudio',
  'sendDocument',
  'sendVoice',
  'editMessageText',
  'editMessageCaption',
  'editMessageMedia',
  'copyMessage',
  'answerInlineQuery',
]);

bot.api.config.use((prev, method, payload, signal) => {
  if (
    payload &&
    typeof payload === 'object' &&
    htmlMethods.has(method) &&
    !('parse_mode' in payload)
  ) {
    Object.assign(payload, { parse_mode: 'HTML' });
  }
  return prev(method, payload, signal);
});
