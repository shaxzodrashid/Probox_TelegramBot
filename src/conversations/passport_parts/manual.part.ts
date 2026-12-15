import { Keyboard } from 'grammy';
import { BotConversation, BotContext } from '../../types/context';
import { i18n } from '../../i18n';
import { normalizeButtonText } from './utils.part';
import type { PassportDataFields } from '../../services/ocr.service';

export async function handleManualMethod(
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
  scan?: PassportDataFields,
): Promise<{ series: string; jshshir: string; lastCtx: BotContext } | null> {
  const back = i18n.t(locale, 'back');
  const reply_markup = new Keyboard().text(back).resized().oneTime();
  let lastCtx = ctx;

  async function ask(field: 'series' | 'jshshir'): Promise<string | null> {
    await ctx.reply(i18n.t(locale, 'settings_passport_enter_' + field), { reply_markup });
    while (true) {
      lastCtx = scan ? await conversation.wait() : await conversation.waitFor('message:text');
      const text = lastCtx.message?.text || '';
      if (normalizeButtonText(text) === normalizeButtonText(back)) return null;
      const value = field === 'series' ? text.toUpperCase().replace(/\s+/g, '') : text.trim();
      if (field === 'series' ? /^[A-Z]{2}\d{7}$/.test(value) : /^\d{14}$/.test(value)) {
        return value;
      }
      await ctx.reply(i18n.t(locale, 'settings_passport_invalid_' + field), { reply_markup });
    }
  }

  if (scan && (!scan.cardNumber || !scan.jshshir)) {
    await ctx.reply(i18n.t(locale, 'settings_passport_missing_data'));
  }
  const series = scan?.cardNumber || (await ask('series'));
  if (!series) return null;
  const jshshir = scan?.jshshir || (await ask('jshshir'));
  return jshshir ? { series, jshshir, lastCtx } : null;
}
