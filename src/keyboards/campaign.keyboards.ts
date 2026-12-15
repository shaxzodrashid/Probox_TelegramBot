import { InlineKeyboard } from 'grammy';
import { i18n } from '../i18n';
import { Promotion } from '../services/coupon/promotion.service';

export const ADMIN_PROMOTION_PAGE_CALLBACK_PREFIX = 'apg:';
export const ADMIN_PROMOTION_DETAIL_CALLBACK_PREFIX = 'apd:';
export const ADMIN_PROMOTION_EDIT_CALLBACK_PREFIX = 'ape:';
export const ADMIN_PROMOTION_TOGGLE_CALLBACK_PREFIX = 'apt:';
export const ADMIN_PROMOTION_ARCHIVE_CALLBACK_PREFIX = 'apa:';
export const ADMIN_PROMOTION_IMAGE_REMOVE_CALLBACK_PREFIX = 'apir:';
export const ADMIN_PROMOTION_CREATE_CALLBACK = 'admin_promotion_create';
export const ADMIN_PROMOTION_BACK_TO_LIST_CALLBACK = 'admin_promotions_back';
export const getPromotionsKeyboard = (promotions: Promotion[], locale: string) => {
  const keyboard = new InlineKeyboard();

  promotions.forEach((promotion, index) => {
    keyboard.text(String(index + 1), `promotion_detail:${promotion.id}`);

    if ((index + 1) % 4 === 0 || index === promotions.length - 1) {
      keyboard.row();
    }
  });

  keyboard
    .text(i18n.t(locale, 'back'), 'campaign_back_to_menu');

  return keyboard;
};

export const getPromotionDetailKeyboard = (
  locale: string,
  options: {
    showBackToPromotions?: boolean;
    showCoupons?: boolean;
  } = {},
) => {
  const keyboard = new InlineKeyboard();

  if (options.showBackToPromotions) {
    keyboard.text(i18n.t(locale, 'admin_campaign_promotions_back'), 'campaign_back_to_promotions').row();
  }

  keyboard.text(i18n.t(locale, 'back'), 'campaign_back_to_menu');

  return keyboard;
};

export const getAdminPromotionsKeyboard = (
  promotions: Promotion[],
  page: number,
  totalPages: number,
  locale: string,
) => {
  const keyboard = new InlineKeyboard();

  promotions.forEach((promotion) => {
    const title = locale === 'ru' ? promotion.title_ru : promotion.title_uz;
    const icon = promotion.is_active ? '🟢' : '⚫';
    keyboard.text(`${icon} ${title}`, `${ADMIN_PROMOTION_DETAIL_CALLBACK_PREFIX}${promotion.id}`).row();
  });

  if (totalPages > 1) {
    if (page > 1) {
      keyboard.text('⬅️', `${ADMIN_PROMOTION_PAGE_CALLBACK_PREFIX}${page - 1}`);
    }
    keyboard.text(`${page}/${totalPages}`, 'noop');
    if (page < totalPages) {
      keyboard.text('➡️', `${ADMIN_PROMOTION_PAGE_CALLBACK_PREFIX}${page + 1}`);
    }
    keyboard.row();
  }

  keyboard
    .text(i18n.t(locale, 'admin_campaign_promotion_create'), ADMIN_PROMOTION_CREATE_CALLBACK)
    .row()
    .text(i18n.t(locale, 'admin_back_to_menu'), 'admin_back_to_menu');

  return keyboard;
};

export const getAdminPromotionDetailKeyboard = (
  promotionId: number,
  hasImage: boolean,
  isActive: boolean,
  assignCoupons: boolean,
  locale: string,
) => {
  void assignCoupons;
  const keyboard = new InlineKeyboard();

  keyboard
    .text(i18n.t(locale, 'admin_campaign_edit_slug'), `${ADMIN_PROMOTION_EDIT_CALLBACK_PREFIX}${promotionId}:slug`)
    .text(i18n.t(locale, 'admin_campaign_edit_title_uz'), `${ADMIN_PROMOTION_EDIT_CALLBACK_PREFIX}${promotionId}:title_uz`)
    .row()
    .text(i18n.t(locale, 'admin_campaign_edit_title_ru'), `${ADMIN_PROMOTION_EDIT_CALLBACK_PREFIX}${promotionId}:title_ru`)
    .text(i18n.t(locale, 'admin_campaign_edit_about_uz'), `${ADMIN_PROMOTION_EDIT_CALLBACK_PREFIX}${promotionId}:about_uz`)
    .row()
    .text(i18n.t(locale, 'admin_campaign_edit_about_ru'), `${ADMIN_PROMOTION_EDIT_CALLBACK_PREFIX}${promotionId}:about_ru`)
    .text(i18n.t(locale, 'admin_campaign_edit_image'), `${ADMIN_PROMOTION_EDIT_CALLBACK_PREFIX}${promotionId}:cover_image`)
    .row()
    .text(i18n.t(locale, 'admin_campaign_edit_starts_at'), `${ADMIN_PROMOTION_EDIT_CALLBACK_PREFIX}${promotionId}:starts_at`)
    .text(i18n.t(locale, 'admin_campaign_edit_ends_at'), `${ADMIN_PROMOTION_EDIT_CALLBACK_PREFIX}${promotionId}:ends_at`)
    .row()
    .text(
      isActive ? i18n.t(locale, 'admin_campaign_make_inactive') : i18n.t(locale, 'admin_campaign_make_active'),
      `${ADMIN_PROMOTION_TOGGLE_CALLBACK_PREFIX}${promotionId}`,
    )
    .row();

  if (hasImage) {
    keyboard
      .text(
        i18n.t(locale, 'admin_campaign_remove_image'),
        `${ADMIN_PROMOTION_IMAGE_REMOVE_CALLBACK_PREFIX}${promotionId}`,
      )
      .row();
  } else {
    keyboard.row();
  }

  keyboard
    .text(i18n.t(locale, 'admin_campaign_archive'), `${ADMIN_PROMOTION_ARCHIVE_CALLBACK_PREFIX}${promotionId}`)
    .row()
    .text(i18n.t(locale, 'admin_campaign_promotions_back'), ADMIN_PROMOTION_BACK_TO_LIST_CALLBACK);

  return keyboard;
};
