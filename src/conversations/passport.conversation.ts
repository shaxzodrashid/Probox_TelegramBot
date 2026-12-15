import { Keyboard } from 'grammy';
import { BotConversation, BotContext } from '../types/context';
import { i18n } from '../i18n';
import { getMainKeyboardByLocale } from '../keyboards';
import { UserService } from '../services/user.service';
import { minioService } from '../services/minio.service';
import { logger } from '../utils/logger';
import { normalizeButtonText } from './passport_parts/utils.part';
import { downloadTelegramPhoto } from '../utils/telegram/telegram-file.util';
import { getLocaleFromConversation } from '../utils/locale';
import { handlePhotoMethod } from './passport_parts/photo.part';
import { handleManualMethod } from './passport_parts/manual.part';
import { runConfirmationLoop } from './passport_parts/confirmation.part';
import { askForAddress, submitApplication } from './application.conversation';
import { redisService } from '../redis/redis.service';
import { runImageJob } from '../utils/passport/image-job';
import { isMessageToDeleteNotFoundError } from '../utils/telegram/telegram-errors';

export async function addPassportDataConversation(conversation: BotConversation, ctx: BotContext) {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const locale = await getLocaleFromConversation(conversation);
  try {
    const isAdmin = await conversation.external(async () =>
      Boolean((await UserService.getUserByTelegramId(telegramId))?.is_admin),
    );
    const shouldResumeApplication = await conversation.external(
      async () => (await redisService.get<string>(`pendingAction:${telegramId}`)) === 'application',
    );
    const photo = i18n.t(locale, 'settings_passport_method_photo');
    const manual = i18n.t(locale, 'settings_passport_method_manual');
    const reply_markup = new Keyboard().text(photo).text(manual).resized().oneTime();
    let data: Awaited<ReturnType<typeof handleManualMethod>> = null;
    let photos: Awaited<ReturnType<typeof handlePhotoMethod>> = null;
    while (!data) {
      await ctx.reply(i18n.t(locale, 'settings_add_passport_method'), { reply_markup });
      const choice = await conversation.wait();
      const text = normalizeButtonText(choice.message?.text);
      if (text === normalizeButtonText(photo)) {
        photos = await handlePhotoMethod(conversation, choice, locale);
        data = photos;
      } else if (text === normalizeButtonText(manual)) {
        data = await handleManualMethod(conversation, choice, locale);
      }
    }

    const confirmed = await runConfirmationLoop(conversation, data.lastCtx, locale, data);
    let currentCtx = confirmed.lastCtx;
    const saving = await currentCtx
      .reply(i18n.t(locale, 'settings_passport_saving'))
      .catch(() => null);
    await currentCtx.replyWithChatAction('typing').catch(() => {});

    try {
      await conversation.external(async (outside) => {
        if (photos) {
          // Telegram file IDs are stable. Resolve fresh paths after confirmation
          // and get both sides before replacing any previously saved images.
          const buffers: Buffer[] = [];
          for (const fileId of photos.fileIds) {
            const image =
              (await downloadTelegramPhoto(outside, fileId)) ??
              (await downloadTelegramPhoto(outside, fileId));
            if (!image) throw new Error('Passport image download failed');
            buffers.push(image);
          }
          await minioService.uploadUserPassport(telegramId, buffers);
        }
        await UserService.updateUserPassportData(telegramId, confirmed.jshshir, confirmed.series);
        if (photos?.firstName || photos?.lastName) {
          const user = await UserService.getUserByTelegramId(telegramId);
          if (
            user &&
            ((!user.first_name && photos.firstName) || (!user.last_name && photos.lastName))
          ) {
            await UserService.updateUserName(
              telegramId,
              user.first_name || photos.firstName,
              user.last_name || photos.lastName,
            );
          }
        }
      });
    } catch (error) {
      logger.error('[Passport] Could not save passport', error);
      await currentCtx.reply(i18n.t(locale, 'settings_passport_save_error'));
      return;
    } finally {
      if (saving) await ctx.api.deleteMessage(saving.chat.id, saving.message_id).catch(() => {});
    }

    await currentCtx.reply(i18n.t(locale, 'settings_passport_ask_face_id'), {
      reply_markup: { remove_keyboard: true },
    });
    while (true) {
      currentCtx = await conversation.wait();
      const photos = currentCtx.message?.photo;
      if (!photos?.length) {
        await currentCtx.reply(i18n.t(locale, 'settings_passport_ask_face_id'));
        continue;
      }
      const feedback = await currentCtx.reply(
        i18n.t(locale, 'settings_passport_face_id_processing'),
      );
      await currentCtx.replyWithChatAction('typing').catch(() => {});
      const outcome = await conversation.external(async (outside) => {
        const image = await downloadTelegramPhoto(outside, photos[photos.length - 1].file_id);
        if (!image) return 'admin_error_generic';
        try {
          if (!(await runImageJob('face', image))) return 'settings_passport_face_id_error';
        } catch (error) {
          logger.error('[Passport] Face detection failed', error);
          return 'settings_passport_face_id_error';
        }
        try {
          await minioService.uploadFaceId(telegramId, image);
          return 'settings_passport_face_id_success';
        } catch (error) {
          logger.error('[Passport] Face ID storage failed', error);
          return 'settings_passport_face_id_storage_error';
        }
      });
      await currentCtx.api
        .editMessageText(feedback.chat.id, feedback.message_id, i18n.t(locale, outcome))
        .catch((err) => {
          if (!isMessageToDeleteNotFoundError(err)) throw err;
        });
      if (outcome === 'settings_passport_face_id_success') break;
    }
    currentCtx = await askForAddress(conversation, currentCtx, locale, telegramId);

    if (shouldResumeApplication) {
      await ctx.reply(i18n.t(locale, 'settings_passport_success'), {
        reply_markup: { remove_keyboard: true },
      });
      try {
        await submitApplication(conversation, currentCtx, locale);
      } catch (err) {
        logger.error('[Passport] Failed to submit application after passport save:', err);
        await currentCtx.reply(i18n.t(locale, 'application_error')).catch(() => {});
      }
      return;
    }

    await ctx.reply(i18n.t(locale, 'settings_passport_success'), {
      reply_markup: getMainKeyboardByLocale(locale, isAdmin, true),
    });
  } catch (err) {
    logger.error('[Passport] UNHANDLED ERROR in conversation:', err);
    await ctx.reply(i18n.t(locale, 'admin_error_generic')).catch(() => {});
  }
}
