import { getLocaleFromConversation } from '../utils/locale';
import { InlineKeyboard, InputFile, Keyboard } from 'grammy';
import { BotContext, BotConversation } from '../types/context';
import {
  CreatePromotionInput,
  Promotion,
  PromotionImageInput,
  PromotionService,
  UpdatePromotionInput,
} from '../services/coupon/promotion.service';
import { getAdminMenuKeyboard } from '../keyboards/admin.keyboards';
import {
  getAdminPromotionDetailKeyboard,
  getAdminPromotionsKeyboard,
} from '../keyboards/campaign.keyboards';
import { i18n } from '../i18n';
import { formatDateTimeForLocale } from '../utils/time/tashkent-time.util';
import { buildPromotionText, getPromotionCaptionLength } from '../utils/formatting/promotion-text.util';
import { telegramMessageToHtml } from '../utils/telegram/telegram-rich-text.util';
import { downloadTelegramPhoto } from '../utils/telegram/telegram-file.util';
import { minioService } from '../services/minio.service';
import { logger } from '../utils/logger';

type PromotionDraft = CreatePromotionInput & {
  image?: PromotionImageInput | null;
};

const PROMOTION_CONFIRM_SAVE_CALLBACK = 'promotion_confirm_save';
const PROMOTION_CONFIRM_CANCEL_CALLBACK = 'promotion_confirm_cancel';
const PROMOTION_LONG_CONTENT_KEEP_CALLBACK = 'promotion_long_content_keep';
const PROMOTION_LONG_CONTENT_EDIT_CALLBACK = 'promotion_long_content_edit';
const PROMOTION_LONG_CONTENT_CANCEL_CALLBACK = 'promotion_long_content_cancel';
const UZBEKISTAN_UTC_OFFSET = '+05:00';
const PROMOTIONS_PAGE_SIZE = 6;
const TELEGRAM_CAPTION_LIMIT = 1024;

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const getSkipKeyboard = (locale: string) =>
  new Keyboard()
    .text(i18n.t(locale, 'admin_campaign_skip'))
    .text(i18n.t(locale, 'admin_cancel'))
    .resized()
    .oneTime();

const getConfirmKeyboard = (locale: string) =>
  new InlineKeyboard()
    .text(i18n.t(locale, 'admin_confirm_yes'), PROMOTION_CONFIRM_SAVE_CALLBACK)
    .text(i18n.t(locale, 'admin_confirm_no'), PROMOTION_CONFIRM_CANCEL_CALLBACK);

const getLongContentDecisionKeyboard = (locale: string) =>
  new InlineKeyboard()
    .text(i18n.t(locale, 'admin_campaign_long_content_keep'), PROMOTION_LONG_CONTENT_KEEP_CALLBACK)
    .text(i18n.t(locale, 'admin_campaign_long_content_edit'), PROMOTION_LONG_CONTENT_EDIT_CALLBACK)
    .row()
    .text(i18n.t(locale, 'admin_cancel'), PROMOTION_LONG_CONTENT_CANCEL_CALLBACK);

const getLocaleChoiceKeyboard = (locale: string, options: Array<'uz' | 'ru'>) => {
  const keyboard = new Keyboard();

  if (options.includes('uz')) {
    keyboard.text(i18n.t(locale, 'admin_campaign_long_content_edit_uz'));
  }
  if (options.includes('ru')) {
    keyboard.text(i18n.t(locale, 'admin_campaign_long_content_edit_ru'));
  }

  return keyboard
    .row()
    .text(i18n.t(locale, 'admin_cancel'))
    .resized()
    .oneTime();
};

const getActiveChoiceKeyboard = (locale: string) =>
  new Keyboard()
    .text(i18n.t(locale, 'admin_yes'))
    .text(i18n.t(locale, 'admin_no'))
    .row()
    .text(i18n.t(locale, 'admin_cancel'))
    .resized()
    .oneTime();

const getCancelKeyboard = (locale: string) =>
  new Keyboard()
    .text(i18n.t(locale, 'admin_cancel'))
    .resized()
    .oneTime();

const isCancelText = (value: string, locale: string): boolean => value === i18n.t(locale, 'admin_cancel');
const isSkipText = (value: string, locale: string): boolean => value === i18n.t(locale, 'admin_campaign_skip');

const slugPattern = /^[a-z0-9][a-z0-9_-]{1,119}$/;

const parsePromotionDate = (value: string): Date | null => {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?$/);
  if (!match) {
    return null;
  }

  const [, year, month, day, hours = '00', minutes = '00'] = match;
  const date = new Date(`${year}-${month}-${day}T${hours}:${minutes}:00${UZBEKISTAN_UTC_OFFSET}`);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
};

const getPromotionImageInput = async (promotion: Promotion): Promise<InputFile | null> => {
  if (!promotion.cover_image_object_key) {
    return null;
  }

  try {
    const buffer = await minioService.getFileAsBuffer(promotion.cover_image_object_key);
    return new InputFile(buffer, promotion.cover_image_file_name || `promotion-${promotion.id}.jpg`);
  } catch (error) {
    logger.error('Error loading promotion image from MinIO:', error);
    return null;
  }
};

const buildAdminPromotionsListText = (
  locale: string,
  total: number,
  page: number,
  totalPages: number,
): string => {
  return `${i18n.t(locale, 'admin_campaign_promotions')}\n\n${i18n.t(locale, 'admin_campaign_promotions_page', {
    total: total.toString(),
    current: page.toString(),
    pages: totalPages.toString(),
  })}`;
};

const buildAdminPromotionSummary = (promotion: Promotion, locale: string): string => {
  const currentTitle = locale === 'ru' ? promotion.title_ru : promotion.title_uz;
  const status = promotion.is_active
    ? i18n.t(locale, 'admin_campaign_status_active')
    : i18n.t(locale, 'admin_campaign_status_inactive');

  return [
    `<b>${i18n.t(locale, 'admin_campaign_promotion_detail_header')}</b>`,
    '',
    `<b>${escapeHtml(currentTitle)}</b>`,
    `${i18n.t(locale, 'admin_campaign_slug_label')}: <code>${escapeHtml(promotion.slug)}</code>`,
    `${i18n.t(locale, 'admin_campaign_status_label')}: ${escapeHtml(status)}`,
    `${i18n.t(locale, 'admin_campaign_starts_at_label')}: ${escapeHtml(formatDateTimeForLocale(promotion.starts_at, locale))}`,
    `${i18n.t(locale, 'admin_campaign_ends_at_label')}: ${escapeHtml(formatDateTimeForLocale(promotion.ends_at, locale))}`,
    `${i18n.t(locale, 'admin_campaign_image_label')}: ${promotion.cover_image_object_key ? escapeHtml(i18n.t(locale, 'admin_yes')) : escapeHtml(i18n.t(locale, 'admin_no'))}`,
    '',
    `${i18n.t(locale, 'admin_campaign_title_uz_label')}: ${escapeHtml(promotion.title_uz)}`,
    `${i18n.t(locale, 'admin_campaign_title_ru_label')}: ${escapeHtml(promotion.title_ru)}`,
  ].join('\n');
}

const getPromotionCaptionOverflows = (draft: CreatePromotionInput | Promotion): Array<{
  localeCode: 'uz' | 'ru';
  length: number;
}> => {
  const checks: Array<{ localeCode: 'uz' | 'ru'; title: string; body: string }> = [
    { localeCode: 'uz', title: draft.title_uz, body: draft.about_uz },
    { localeCode: 'ru', title: draft.title_ru, body: draft.about_ru },
  ];

  return checks
    .map(({ localeCode, title, body }) => ({
      localeCode,
      length: getPromotionCaptionLength(title, body),
    }))
    .filter(({ length }) => length > TELEGRAM_CAPTION_LIMIT);
};

const buildLongContentWarningText = (
  locale: string,
  overflows: Array<{ localeCode: 'uz' | 'ru'; length: number }>,
): string => {
  const lines = [
    `<b>${i18n.t(locale, 'admin_campaign_long_content_title')}</b>`,
    '',
    i18n.t(locale, 'admin_campaign_long_content_body', {
      limit: TELEGRAM_CAPTION_LIMIT.toString(),
    }),
    '',
  ];

  overflows.forEach(({ localeCode, length }) => {
    lines.push(i18n.t(locale, 'admin_campaign_long_content_item', {
      locale: localeCode.toUpperCase(),
      count: length.toString(),
    }));
  });

  lines.push('');
  lines.push(i18n.t(locale, 'admin_campaign_long_content_question'));

  return lines.join('\n');
};

const buildDraftSummary = (draft: CreatePromotionInput | Promotion, locale: string): string => {
  const status = draft.is_active
    ? i18n.t(locale, 'admin_campaign_status_active')
    : i18n.t(locale, 'admin_campaign_status_inactive');

  return [
    `<b>${i18n.t(locale, 'admin_campaign_preview_summary')}</b>`,
    '',
    `${i18n.t(locale, 'admin_campaign_slug_label')}: <code>${escapeHtml(draft.slug)}</code>`,
    `${i18n.t(locale, 'admin_campaign_status_label')}: ${escapeHtml(status)}`,
    `${i18n.t(locale, 'admin_campaign_starts_at_label')}: ${escapeHtml(formatDateTimeForLocale(draft.starts_at, locale))}`,
    `${i18n.t(locale, 'admin_campaign_ends_at_label')}: ${escapeHtml(formatDateTimeForLocale(draft.ends_at, locale))}`,
    '',
    `${i18n.t(locale, 'admin_campaign_title_uz_label')}: ${escapeHtml(draft.title_uz)}`,
    `${i18n.t(locale, 'admin_campaign_title_ru_label')}: ${escapeHtml(draft.title_ru)}`,
  ].join('\n');
}

const sendPreviewMessage = async (
  ctx: BotContext,
  locale: string,
  draft: CreatePromotionInput | Promotion,
  image?: InputFile | null,
) => {
  const title = locale === 'ru' ? draft.title_ru : draft.title_uz;
  const body = locale === 'ru' ? draft.about_ru : draft.about_uz;
  const text = buildPromotionText(title, body);

  if (image) {
    try {
      await ctx.replyWithPhoto(image, {
        caption: text,
        parse_mode: 'HTML',
      });
      return;
    } catch {
      logger.warn('Promotion preview caption was too large or invalid, falling back to separate text preview.');
      await ctx.replyWithPhoto(image, {
        caption: escapeHtml(title),
        parse_mode: 'HTML',
      });
    }
  }

  await ctx.reply(text, {
    parse_mode: 'HTML',
  });
};

const sendDraftPreview = async (ctx: BotContext, locale: string, draft: PromotionDraft) => {
  const image = draft.image ? new InputFile(draft.image.buffer, draft.image.fileName || 'promotion.jpg') : null;
  await sendPreviewMessage(ctx, locale, draft, image);
};

const sendDraftConfirmation = async (ctx: BotContext, locale: string, draft: PromotionDraft) => {
  await ctx.reply(buildDraftSummary(draft, locale), {
    parse_mode: 'HTML',
    reply_markup: getConfirmKeyboard(locale),
  });
};

const askConfirmSave = async (conversation: BotConversation, locale: string): Promise<boolean> => {
  while (true) {
    const confirmCtx = await conversation.waitFor('callback_query:data');
    const action = confirmCtx.callbackQuery.data;
    await confirmCtx.answerCallbackQuery().catch(() => undefined);

    if (action === PROMOTION_CONFIRM_SAVE_CALLBACK) {
      return true;
    }

    if (action === PROMOTION_CONFIRM_CANCEL_CALLBACK) {
      await confirmCtx.reply(i18n.t(locale, 'admin_cancelled'), {
        reply_markup: getAdminMenuKeyboard(locale),
      });
      return false;
    }
  }
};

const askLongContentDecision = async (
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
  overflows: Array<{ localeCode: 'uz' | 'ru'; length: number }>,
): Promise<'keep' | 'edit' | 'cancel'> => {
  await ctx.reply(buildLongContentWarningText(locale, overflows), {
    parse_mode: 'HTML',
    reply_markup: getLongContentDecisionKeyboard(locale),
  });

  while (true) {
    const confirmCtx = await conversation.waitFor('callback_query:data');
    const action = confirmCtx.callbackQuery.data;
    await confirmCtx.answerCallbackQuery().catch(() => undefined);

    if (action === PROMOTION_LONG_CONTENT_KEEP_CALLBACK) {
      return 'keep';
    }

    if (action === PROMOTION_LONG_CONTENT_EDIT_CALLBACK) {
      return 'edit';
    }

    if (action === PROMOTION_LONG_CONTENT_CANCEL_CALLBACK) {
      await confirmCtx.reply(i18n.t(locale, 'admin_cancelled'), {
        reply_markup: getAdminMenuKeyboard(locale),
      });
      return 'cancel';
    }
  }
};

const askLongContentLocaleToEdit = async (
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
  options: Array<'uz' | 'ru'>,
): Promise<'uz' | 'ru' | null> => {
  if (options.length === 1) {
    return options[0];
  }

  const uzLabel = i18n.t(locale, 'admin_campaign_long_content_edit_uz');
  const ruLabel = i18n.t(locale, 'admin_campaign_long_content_edit_ru');

  await ctx.reply(i18n.t(locale, 'admin_campaign_long_content_choose_locale'), {
    reply_markup: getLocaleChoiceKeyboard(locale, options),
  });

  while (true) {
    const messageCtx = await conversation.waitFor('message:text');
    const value = messageCtx.message.text.trim();

    if (isCancelText(value, locale)) {
      await messageCtx.reply(i18n.t(locale, 'admin_cancelled'), {
        reply_markup: getAdminMenuKeyboard(locale),
      });
      return null;
    }

    if (value === uzLabel && options.includes('uz')) {
      return 'uz';
    }

    if (value === ruLabel && options.includes('ru')) {
      return 'ru';
    }

    await messageCtx.reply(i18n.t(locale, 'admin_campaign_long_content_choose_locale_invalid'), {
      reply_markup: getLocaleChoiceKeyboard(locale, options),
    });
  }
};

const reviewLongContentWarning = async (
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
  draft: PromotionDraft,
): Promise<boolean> => {
  if (!draft.image) {
    return true;
  }

  while (true) {
    const overflows = getPromotionCaptionOverflows(draft);
    if (overflows.length === 0) {
      return true;
    }

    const decision = await askLongContentDecision(conversation, ctx, locale, overflows);
    if (decision === 'keep') {
      return true;
    }
    if (decision === 'cancel') {
      return false;
    }

    const localeToEdit = await askLongContentLocaleToEdit(
      conversation,
      ctx,
      locale,
      overflows.map(({ localeCode }) => localeCode),
    );

    if (!localeToEdit) {
      return false;
    }

    const promptKey =
      localeToEdit === 'uz' ? 'admin_campaign_edit_prompt_about_uz' : 'admin_campaign_edit_prompt_about_ru';
    const nextValue = await waitForRichTextMessage(conversation, ctx, locale, i18n.t(locale, promptKey));

    if (nextValue === null) {
      return false;
    }

    if (localeToEdit === 'uz') {
      draft.about_uz = nextValue;
    } else {
      draft.about_ru = nextValue;
    }

  }
};

const waitForText = async (
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
  prompt: string,
  options?: {
    skipAllowed?: boolean;
    keyboard?: Keyboard;
  },
): Promise<string | null | typeof SKIP_SYMBOL> => {
  const keyboard = options?.keyboard || (options?.skipAllowed ? getSkipKeyboard(locale) : getCancelKeyboard(locale));
  await ctx.reply(prompt, { reply_markup: keyboard });

  while (true) {
    const messageCtx = await conversation.waitFor('message:text');
    const value = messageCtx.message.text.trim();

    if (isCancelText(value, locale)) {
      await messageCtx.reply(i18n.t(locale, 'admin_cancelled'), {
        reply_markup: getAdminMenuKeyboard(locale),
      });
      return null;
    }

    if (options?.skipAllowed && isSkipText(value, locale)) {
      return SKIP_SYMBOL;
    }

    return value;
  }
};

const SKIP_SYMBOL = Symbol('skip');

const waitForRichTextMessage = async (
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
  prompt: string,
): Promise<string | null> => {
  await ctx.reply(prompt, {
    reply_markup: getCancelKeyboard(locale),
  });

  while (true) {
    const messageCtx = await conversation.wait();
    const messageText = messageCtx.message?.text || messageCtx.message?.caption || '';

    if (messageCtx.message?.text && isCancelText(messageCtx.message.text.trim(), locale)) {
      await messageCtx.reply(i18n.t(locale, 'admin_cancelled'), {
        reply_markup: getAdminMenuKeyboard(locale),
      });
      return null;
    }

    if (!messageText) {
      await messageCtx.reply(i18n.t(locale, 'admin_campaign_rich_text_required'), {
        reply_markup: getCancelKeyboard(locale),
      });
      continue;
    }

    return telegramMessageToHtml(messageCtx.message!);
  }
};

const waitForOptionalImage = async (
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
  prompt: string,
): Promise<PromotionImageInput | null | typeof SKIP_SYMBOL> => {
  await ctx.reply(prompt, {
    reply_markup: getSkipKeyboard(locale),
  });

  while (true) {
    const messageCtx = await conversation.wait();
    const text = messageCtx.message?.text?.trim();

    if (text && isCancelText(text, locale)) {
      await messageCtx.reply(i18n.t(locale, 'admin_cancelled'), {
        reply_markup: getAdminMenuKeyboard(locale),
      });
      return null;
    }

    if (text && isSkipText(text, locale)) {
      return SKIP_SYMBOL;
    }

    const photo = messageCtx.message?.photo?.[messageCtx.message.photo.length - 1];
    if (!photo) {
      await messageCtx.reply(i18n.t(locale, 'admin_campaign_photo_required'), {
        reply_markup: getSkipKeyboard(locale),
      });
      continue;
    }

    const buffer = await downloadTelegramPhoto(messageCtx, photo.file_id);
    if (!buffer) {
      await messageCtx.reply(i18n.t(locale, 'admin_campaign_photo_download_error'), {
        reply_markup: getSkipKeyboard(locale),
      });
      continue;
    }

    return {
      buffer,
      fileName: `image-${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
    };
  }
};

const waitForOptionalDate = async (
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
  prompt: string,
): Promise<Date | null | typeof SKIP_SYMBOL> => {
  await ctx.reply(prompt, {
    reply_markup: getSkipKeyboard(locale),
  });

  while (true) {
    const messageCtx = await conversation.waitFor('message:text');
    const value = messageCtx.message.text.trim();

    if (isCancelText(value, locale)) {
      await messageCtx.reply(i18n.t(locale, 'admin_cancelled'), {
        reply_markup: getAdminMenuKeyboard(locale),
      });
      return null;
    }

    if (isSkipText(value, locale)) {
      return SKIP_SYMBOL;
    }

    const parsed = parsePromotionDate(value);
    if (!parsed) {
      await messageCtx.reply(i18n.t(locale, 'admin_campaign_invalid_datetime'), {
        reply_markup: getSkipKeyboard(locale),
      });
      continue;
    }

    return parsed;
  }
};

const waitForActiveState = async (
  conversation: BotConversation,
  ctx: BotContext,
  locale: string,
  prompt: string,
): Promise<boolean | null> => {
  await ctx.reply(prompt, {
    reply_markup: getActiveChoiceKeyboard(locale),
  });

  while (true) {
    const messageCtx = await conversation.waitFor('message:text');
    const value = messageCtx.message.text.trim();

    if (isCancelText(value, locale)) {
      await messageCtx.reply(i18n.t(locale, 'admin_cancelled'), {
        reply_markup: getAdminMenuKeyboard(locale),
      });
      return null;
    }

    if (value === i18n.t(locale, 'admin_yes')) {
      return true;
    }

    if (value === i18n.t(locale, 'admin_no')) {
      return false;
    }

    await messageCtx.reply(i18n.t(locale, 'admin_campaign_choose_yes_no'), {
      reply_markup: getActiveChoiceKeyboard(locale),
    });
  }
};

export const showAdminPromotionsList = async (ctx: BotContext, locale: string, page: number = 1) => {
  const result = await PromotionService.listPromotionsPage(page, PROMOTIONS_PAGE_SIZE);
  if (ctx.session) {
    ctx.session.adminPromotionListPage = result.page;
  }

  await ctx.reply(buildAdminPromotionsListText(locale, result.total, result.page, result.totalPages), {
    reply_markup: getAdminPromotionsKeyboard(result.data, result.page, result.totalPages, locale),
  });
};

export const showAdminPromotionDetailCard = async (
  ctx: BotContext,
  locale: string,
  promotionId: number,
) => {
  const promotion = await PromotionService.getPromotionForAdmin(promotionId);
  if (!promotion) {
    await ctx.reply(i18n.t(locale, 'campaign_promotion_not_found'), {
      reply_markup: getAdminMenuKeyboard(locale),
    });
    return;
  }

  const summary = buildAdminPromotionSummary(promotion, locale);
  const keyboard = getAdminPromotionDetailKeyboard(
    promotion.id,
    Boolean(promotion.cover_image_object_key),
    promotion.is_active,
    promotion.assign_coupons,
    locale,
  );
  const image = await getPromotionImageInput(promotion);

  if (image) {
    try {
      await ctx.replyWithPhoto(image, {
        caption: summary,
        parse_mode: 'HTML',
        reply_markup: keyboard,
      });
      return;
    } catch {
      logger.warn('Promotion detail caption fallback triggered.');
    }
  }

  await ctx.reply(summary, {
    parse_mode: 'HTML',
    reply_markup: keyboard,
  });
};

export async function adminPromotionCreateConversation(
  conversation: BotConversation,
  ctx: BotContext,
) {
  const locale = await getLocaleFromConversation(conversation);
  const draft: PromotionDraft = {
    slug: '',
    title_uz: '',
    title_ru: '',
    about_uz: '',
    about_ru: '',
    starts_at: null,
    ends_at: null,
    is_active: true,
    assign_coupons: false,
    image: null,
  };

  while (true) {
    const slug = await waitForText(
      conversation,
      ctx,
      locale,
      i18n.t(locale, 'admin_campaign_ask_slug'),
    );

    if (slug === null || slug === SKIP_SYMBOL) {
      return;
    }

    if (!slugPattern.test(slug)) {
      await ctx.reply(i18n.t(locale, 'admin_campaign_invalid_slug'), {
        reply_markup: getCancelKeyboard(locale),
      });
      continue;
    }

    const existing = await conversation.external(() => PromotionService.getPromotionBySlug(slug));
    if (existing) {
      await ctx.reply(i18n.t(locale, 'admin_campaign_slug_exists'), {
        reply_markup: getCancelKeyboard(locale),
      });
      continue;
    }

    draft.slug = slug;
    break;
  }

  for (const field of ['title_uz', 'title_ru'] as const) {
    const value = await waitForText(conversation, ctx, locale, i18n.t(locale, 'admin_campaign_ask_' + field));
    if (value === null || value === SKIP_SYMBOL) return;
    draft[field] = value;
  }
  for (const field of ['about_uz', 'about_ru'] as const) {
    const value = await waitForRichTextMessage(conversation, ctx, locale, i18n.t(locale, 'admin_campaign_ask_' + field));
    if (value === null) return;
    draft[field] = value;
  }

  const image = await waitForOptionalImage(
    conversation,
    ctx,
    locale,
    i18n.t(locale, 'admin_campaign_ask_image'),
  );
  if (image === null) {
    return;
  }
  draft.image = image === SKIP_SYMBOL ? null : image;

  for (const field of ['starts_at', 'ends_at'] as const) {
    const value = await waitForOptionalDate(conversation, ctx, locale, i18n.t(locale, 'admin_campaign_ask_' + field));
    if (value === null) return;
    draft[field] = value === SKIP_SYMBOL ? null : value;
  }

  const isActive = await waitForActiveState(
    conversation,
    ctx,
    locale,
    i18n.t(locale, 'admin_campaign_ask_is_active'),
  );
  if (isActive === null) {
    return;
  }
  draft.is_active = isActive;

  const warningAccepted = await reviewLongContentWarning(conversation, ctx, locale, draft);
  if (!warningAccepted) {
    return;
  }
  await sendDraftPreview(ctx, locale, draft);
  await sendDraftConfirmation(ctx, locale, draft);
  const confirmed = await askConfirmSave(conversation, locale);

  if (!confirmed) {
    return;
  }

  try {
    const createInput: CreatePromotionInput = {
      slug: draft.slug,
      title_uz: draft.title_uz,
      title_ru: draft.title_ru,
      about_uz: draft.about_uz,
      about_ru: draft.about_ru,
      ends_at: draft.ends_at,
      is_active: draft.is_active,
      assign_coupons: draft.assign_coupons,
    };
    const created = await conversation.external(() => PromotionService.createPromotion(createInput));
    if (draft.image) {
      await conversation.external(() => PromotionService.replacePromotionImage(created.id, draft.image!));
    }

    await ctx.reply(i18n.t(locale, 'admin_campaign_promotion_created'), {
      reply_markup: getAdminMenuKeyboard(locale),
    });
    await showAdminPromotionDetailCard(ctx, locale, created.id);
  } catch (error) {
    logger.error('Error creating promotion:', error);
    await ctx.reply(i18n.t(locale, 'admin_error'), {
      reply_markup: getAdminMenuKeyboard(locale),
    });
  }
}

export async function adminPromotionEditConversation(
  conversation: BotConversation,
  ctx: BotContext,
) {
  const { locale, target } = await conversation.external(({ session }) => ({
    locale: session?.__language_code || 'uz',
    target: session?.adminPromotionEditTarget,
  }));

  if (!target) {
    await ctx.reply(i18n.t(locale, 'admin_error'), {
      reply_markup: getAdminMenuKeyboard(locale),
    });
    return;
  }

  const clearTarget = () => conversation.external(({ session }) => {
    session.adminPromotionEditTarget = undefined;
  });
  const promotion = await conversation.external(() => PromotionService.getPromotionForAdmin(target.promotionId));
  if (!promotion) {
    await ctx.reply(i18n.t(locale, 'campaign_promotion_not_found'), {
      reply_markup: getAdminMenuKeyboard(locale),
    });
    await clearTarget();
    return;
  }

  const update: UpdatePromotionInput = {};
  let imageUpdate: PromotionImageInput | null | typeof SKIP_SYMBOL = SKIP_SYMBOL;

  switch (target.field) {
    case 'slug': {
      while (true) {
        const slug = await waitForText(conversation, ctx, locale, i18n.t(locale, 'admin_campaign_edit_prompt_slug'));
        if (slug === null || slug === SKIP_SYMBOL) {
          await clearTarget();
          return;
        }
        if (!slugPattern.test(slug)) {
          await ctx.reply(i18n.t(locale, 'admin_campaign_invalid_slug'), {
            reply_markup: getCancelKeyboard(locale),
          });
          continue;
        }

        const existing = await conversation.external(() => PromotionService.getPromotionBySlug(slug));
        if (existing && existing.id !== promotion.id) {
          await ctx.reply(i18n.t(locale, 'admin_campaign_slug_exists'), {
            reply_markup: getCancelKeyboard(locale),
          });
          continue;
        }

        update.slug = slug;
        break;
      }
      break;
    }
    case 'title_uz':
    case 'title_ru':
    case 'about_uz':
    case 'about_ru': {
      const read = target.field.startsWith('title_') ? waitForText : waitForRichTextMessage;
      const value = await read(conversation, ctx, locale, i18n.t(locale, 'admin_campaign_edit_prompt_' + target.field));
      if (value === null || value === SKIP_SYMBOL) return clearTarget();
      update[target.field] = value;
      break;
    }
    case 'cover_image': {
      const value = await waitForOptionalImage(
        conversation,
        ctx,
        locale,
        i18n.t(locale, 'admin_campaign_edit_prompt_image'),
      );
      if (value === null) {
        await clearTarget();
        return;
      }
      if (value === SKIP_SYMBOL) {
        await clearTarget();
        await ctx.reply(i18n.t(locale, 'admin_cancelled'), {
          reply_markup: getAdminMenuKeyboard(locale),
        });
        return;
      }
      imageUpdate = value;
      break;
    }
    case 'starts_at':
    case 'ends_at': {
      const value = await waitForOptionalDate(conversation, ctx, locale, i18n.t(locale, 'admin_campaign_edit_prompt_' + target.field));
      if (value === null) return clearTarget();
      update[target.field] = value === SKIP_SYMBOL ? null : value;
      break;
    }
    case 'assign_coupons': {
      await ctx.reply(i18n.t(locale, 'coupon_program_retired'));
      return;
    }
  }

  const preview: Promotion = {
    ...promotion,
    ...update,
  };

  const previewDraft: PromotionDraft = {
    slug: preview.slug,
    title_uz: preview.title_uz,
    title_ru: preview.title_ru,
    about_uz: preview.about_uz,
    about_ru: preview.about_ru,
    is_active: preview.is_active,
    assign_coupons: preview.assign_coupons,
    starts_at: preview.starts_at || null,
    ends_at: preview.ends_at || null,
    image: imageUpdate && imageUpdate !== SKIP_SYMBOL ? imageUpdate : null,
  };

  const warningAccepted = await reviewLongContentWarning(conversation, ctx, locale, previewDraft);
  if (!warningAccepted) {
    await clearTarget();
    return;
  }
  await sendDraftPreview(ctx, locale, previewDraft);
  await sendDraftConfirmation(ctx, locale, previewDraft);
  const confirmed = await askConfirmSave(conversation, locale);
  if (!confirmed) {
    await clearTarget();
    return;
  }

  try {
    if (Object.keys(update).length > 0) {
      await conversation.external(() => PromotionService.updatePromotion(promotion.id, update));
    }

    if (imageUpdate && imageUpdate !== SKIP_SYMBOL) {
      await conversation.external(() => PromotionService.replacePromotionImage(promotion.id, imageUpdate));
    }

    await ctx.reply(i18n.t(locale, 'admin_campaign_promotion_updated'), {
      reply_markup: getAdminMenuKeyboard(locale),
    });
    await showAdminPromotionDetailCard(ctx, locale, promotion.id);
  } catch (error) {
    logger.error('Error updating promotion:', error);
    await ctx.reply(i18n.t(locale, 'admin_error'), {
      reply_markup: getAdminMenuKeyboard(locale),
    });
  } finally {
    await clearTarget();
  }
}
