import { i18n } from '../../i18n';
import { BotContext } from '../../types/context';
import { UserService } from '../../services/user.service';
import { getMainKeyboardByLocale } from '../../keyboards';
import { getAdminMenuKeyboard } from '../../keyboards/admin.keyboards';
import { contractsHandler, backFromContractsToMenuHandler } from '../../handlers/contracts.handler';
import { paymentsHandler, backFromPaymentsToMenuHandler } from '../../handlers/payments.handler';
import { branchesHandler } from '../../handlers/branches.handler';
import {
  settingsHandler,
  changeNameHandler,
  changePhoneHandler,
  changeLanguageHandler,
  addPassportHandler,
} from '../../handlers/settings.handler';
import { supportHandler } from '../../handlers/support.handler';
import {
  adminMenuHandler,
  adminUsersHandler,
  adminBranchesHandler,
  adminBroadcastHandler,
  adminScheduledBroadcastsHandler,
  adminStatsHandler,
  adminExportHandler,
  adminBackToMainMenuHandler,
  adminCampaignPromotionsHandler,
  adminCampaignTemplatesHandler,
  adminFaqSectionHandler,
} from '../../handlers/admin.handler';
import { promotionsHandler, couponsHandler } from '../../handlers/campaign.handler';
import { applicationHandler } from '../../handlers/application.handler';

const SUPPORTED_LOCALES = ['uz', 'ru'] as const;

// One set of handlers backs exact localized buttons and stale keyboard text.
// Wrappers defer access until dispatch so circular bot imports stay safe.
export const menuActions = {
  menu_contracts: (ctx) => contractsHandler(ctx),
  menu_payments: (ctx) => paymentsHandler(ctx),
  menu_branches: (ctx) => branchesHandler(ctx),
  menu_settings: (ctx) => settingsHandler(ctx),
  menu_support: (ctx) => supportHandler(ctx),
  menu_application: (ctx) => applicationHandler(ctx),
  menu_promotions: (ctx) => promotionsHandler(ctx),
  menu_coupons: (ctx) => couponsHandler(ctx),
  application_start_passport_button: (ctx) => addPassportHandler(ctx),
  settings_change_name: (ctx) => changeNameHandler(ctx),
  settings_change_phone: (ctx) => changePhoneHandler(ctx),
  settings_change_language: (ctx) => changeLanguageHandler(ctx),
  settings_add_passport: (ctx) => addPassportHandler(ctx),
  admin_menu: (ctx) => adminMenuHandler(ctx),
  admin_users: (ctx) => adminUsersHandler(ctx),
  admin_branches: (ctx) => adminBranchesHandler(ctx),
  admin_broadcast: (ctx) => adminBroadcastHandler(ctx),
  admin_scheduled_broadcasts: (ctx) => adminScheduledBroadcastsHandler(ctx),
  admin_stats: (ctx) => adminStatsHandler(ctx),
  admin_campaign_promotions: (ctx) => adminCampaignPromotionsHandler(ctx),
  admin_campaign_prizes: (ctx) => couponsHandler(ctx),
  admin_campaign_templates: (ctx) => adminCampaignTemplatesHandler(ctx),
  admin_campaign_coupon_search: (ctx) => couponsHandler(ctx),
  admin_campaign_coupon_export: (ctx) => couponsHandler(ctx),
  admin_faqs: (ctx) => adminFaqSectionHandler(ctx),
  admin_export: (ctx) => adminExportHandler(ctx),
  back_to_user_menu: (ctx) => adminBackToMainMenuHandler(ctx),
} satisfies Record<string, (ctx: BotContext) => Promise<unknown>>;

export const goBack = (ctx: BotContext) =>
  ctx.session.payments?.length
    ? backFromPaymentsToMenuHandler(ctx)
    : backFromContractsToMenuHandler(ctx);

const contextActions = {
  support_cancel: 'cancel_to_menu',
  admin_cancel: 'cancel_to_menu',
  admin_reply_cancel: 'cancel_to_menu',
  resend_otp_button: 'resend_otp',
  share_phone_button: 'share_phone',
  branches_nearest: 'branches_nearest',
  branches_share_location: 'branches_share_location',
  settings_passport_method_photo: 'passport_method_photo',
  settings_passport_method_manual: 'passport_method_manual',
  settings_passport_edit_series: 'passport_edit_series',
  settings_passport_edit_jshshir: 'passport_edit_jshshir',
  settings_passport_confirm_btn: 'passport_confirm',
} as const;

export type UiTextScope = 'global' | 'context';
export type UiActionId =
  | keyof typeof menuActions
  | 'back'
  | 'show_main_menu'
  | (typeof contextActions)[keyof typeof contextActions];
export interface UiTextResolution {
  action: UiActionId;
  scope: UiTextScope;
  legacyAlias?: boolean;
}

export function normalizeUiText(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

function buildUiTextRegistry() {
  const registry = new Map<string, UiTextResolution>();
  const add = (key: string, action: UiActionId, scope: UiTextScope) => {
    for (const locale of SUPPORTED_LOCALES) {
      const text = normalizeUiText(i18n.t(locale, key));
      if (text && !registry.has(text)) registry.set(text, { action, scope });
    }
  };
  for (const key of Object.keys(menuActions) as Array<keyof typeof menuActions>) {
    add(key, key, 'global');
  }
  add('back', 'back', 'global');
  add('payments_main_menu', 'show_main_menu', 'global');
  add('contracts_back_to_menu', 'show_main_menu', 'global');
  for (const [key, action] of Object.entries(contextActions)) add(key, action, 'context');
  for (const text of ['📲 Главное меню', 'Главное меню', '📲 Bosh menyu', 'Bosh menyu']) {
    if (!registry.has(text))
      registry.set(text, { action: 'show_main_menu', scope: 'global', legacyAlias: true });
  }
  return registry;
}

const UI_TEXT_REGISTRY = buildUiTextRegistry();

export function resolveUiTextAction(text?: string | null): UiTextResolution | null {
  if (!text) return null;
  const normalized = normalizeUiText(text);
  const resolution = UI_TEXT_REGISTRY.get(normalized);
  return resolution ? { ...resolution } : null;
}

export async function showSafeMenuFallback(ctx: BotContext): Promise<void> {
  const locale = (await ctx.i18n.getLocale()) || ctx.session?.__language_code || 'uz';
  const telegramId = ctx.from?.id;
  const user = telegramId ? await UserService.getUserByTelegramId(telegramId) : null;
  const isLoggedIn = Boolean(user && !user.is_logged_out);

  if (user?.is_admin && isLoggedIn) {
    await ctx.reply(i18n.t(locale, 'admin_menu_header'), {
      reply_markup: getAdminMenuKeyboard(locale),
    });
    return;
  }

  await ctx.reply(i18n.t(locale, 'welcome_message'), {
    reply_markup: getMainKeyboardByLocale(locale, false, isLoggedIn),
  });
}

export async function routeUiTextAction(
  ctx: BotContext,
  resolution: UiTextResolution,
): Promise<void> {
  const { action } = resolution;
  if (action === 'back') {
    await goBack(ctx);
  } else if (Object.prototype.hasOwnProperty.call(menuActions, action)) {
    await menuActions[action as keyof typeof menuActions](ctx);
  } else {
    await showSafeMenuFallback(ctx);
  }
}
