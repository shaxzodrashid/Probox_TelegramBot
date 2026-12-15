import { InputFile, Keyboard } from 'grammy';
import { BotConversation, BotContext } from '../../types/context';
import { i18n } from '../../i18n';
import { logger } from '../../utils/logger';
import { normalizeButtonText } from './utils.part';
import { handleManualMethod } from './manual.part';
import { downloadTelegramPhoto } from '../../utils/telegram/telegram-file.util';
import sharp from 'sharp';
import jsQR from 'jsqr';
import { OCRService, PassportDataFields } from '../../services/ocr.service';
import path from 'path';
import {
  buildPassportImageVariants,
  PassportImageVariant,
} from '../../utils/passport/passport-image.util';
import { findBestPassportScan } from '../../utils/passport/passport-scan.util';

function normalizeNamePart(value: string | null): string | null {
  if (!value || value.length > 20) return null;
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

function extractPassportDataFromQrPayload(payload: string): PassportDataFields {
  let cardNumber: string | null = null;
  let jshshir: string | null = null;
  let firstName: string | null = null;
  let lastName: string | null = null;

  const match = payload.match(/[IPAC][A-Z<]UZB([A-Z0-9<]{9})[0-9<]([0-9<]{14})</i);
  if (match) {
    cardNumber = match[1].replace(/</g, '').toUpperCase();
    jshshir = match[2].replace(/</g, '');
  }

  const mrzIdCardMatch = payload.match(/\b([A-Z]+)<<([A-Z]+)<{2,}\b/i);
  const mrzPassportMatch = payload.match(/P<UZB([A-Z]+)<<([A-Z]+)<{2,}/i);

  if (mrzIdCardMatch) {
    lastName = mrzIdCardMatch[1];
    firstName = mrzIdCardMatch[2];
  } else if (mrzPassportMatch) {
    lastName = mrzPassportMatch[1];
    firstName = mrzPassportMatch[2];
  }

  return {
    cardNumber,
    jshshir,
    firstName: normalizeNamePart(firstName),
    lastName: normalizeNamePart(lastName),
  };
}

async function scanQrVariant(variant: PassportImageVariant): Promise<PassportDataFields> {
  try {
    const { data, info } = await sharp(variant.buffer)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const code = jsQR(
      new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
      info.width,
      info.height,
    );

    if (!code?.data) {
      return { cardNumber: null, jshshir: null, firstName: null, lastName: null };
    }

    return extractPassportDataFromQrPayload(code.data);
  } catch (err) {
    logger.debug(`[Passport] QR scan error at angle=${variant.angle}: ${err}`);
    return { cardNumber: null, jshshir: null, firstName: null, lastName: null };
  }
}

export async function scanPassportImage(buffer: Buffer) {
  const { variants } = await buildPassportImageVariants(buffer);
  return findBestPassportScan(variants, [
    { source: 'qr', scan: scanQrVariant },
    { source: 'ocr', scan: (variant) => OCRService.extractPassportData(variant.buffer) },
  ]);
}

async function scanPhoto(ctx: BotContext, fileId: string) {
  try {
    const buffer = await downloadTelegramPhoto(ctx, fileId);
    return buffer ? await scanPassportImage(buffer) : null;
  } catch (err) {
    logger.warn('[Passport] Could not scan image, allowing manual entry', err);
    return null;
  }
}

export async function handlePhotoMethod(
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
) {
  const back = i18n.t(locale, 'back');
  const reply_markup = new Keyboard().text(back).resized().oneTime();
  const fileIds: string[] = [];
  let lastCtx = ctx;

  for (const side of ['front', 'back']) {
    const caption = i18n.t(locale, 'settings_passport_prompt_' + side);
    const sample = new InputFile(path.join(__dirname, '../../uploads', side + '.JPG'));
    await ctx.replyWithPhoto(sample, { caption, reply_markup }).catch(async () => {
      await ctx.reply(caption, { reply_markup });
    });
    while (true) {
      lastCtx = await conversation.wait();
      if (normalizeButtonText(lastCtx.message?.text) === normalizeButtonText(back)) return null;
      const photos = lastCtx.message?.photo;
      if (photos?.length) {
        fileIds.push(photos[photos.length - 1].file_id);
        break;
      }
      await ctx.reply(caption, { reply_markup });
    }
  }

  const progress = await ctx
    .reply(i18n.t(locale, 'settings_passport_processing'))
    .catch(() => null);
  await ctx.replyWithChatAction('upload_photo').catch(() => {});
  // grammY replays and clones every external result. Keep only the identifiers
  // and extracted fields until confirmation, never the two image buffers.
  const fields = await conversation.external(async (outside) => {
    const front = await scanPhoto(outside, fileIds[0]);
    const back = await scanPhoto(outside, fileIds[1]);
    return {
      cardNumber: front?.cardNumber || back?.cardNumber || null,
      jshshir: front?.jshshir || back?.jshshir || null,
      firstName: front?.firstName || back?.firstName || null,
      lastName: front?.lastName || back?.lastName || null,
    };
  });
  if (progress) await ctx.api.deleteMessage(progress.chat.id, progress.message_id).catch(() => {});

  const data = await handleManualMethod(conversation, lastCtx, locale, fields);
  return data && { ...data, firstName: fields.firstName, lastName: fields.lastName, fileIds };
}
