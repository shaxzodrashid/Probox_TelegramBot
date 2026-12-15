import {
    BotContext,
    FaqEditableField,
    PromotionEditableField,
} from '../types/context';
import { AdminService } from '../services/admin.service';
import { ExportService } from '../services/export.service';
import { SupportService } from '../services/support/support.service';
import { UserService } from '../services/user.service';
import { BranchService } from '../services/branch.service';
import { BroadcastService } from '../services/broadcast.service';
import { PromotionService } from '../services/coupon/promotion.service';
import { InputFile } from 'grammy';
import {
    getAdminMenuKeyboard,
    getAdminUsersKeyboard,
    getAdminUserDetailKeyboard,
    ADMIN_SCHEDULED_DETAIL_CALLBACK_PREFIX,
    ADMIN_SCHEDULED_EDIT_MESSAGE_CALLBACK_PREFIX,
    ADMIN_SCHEDULED_PAGE_CALLBACK_PREFIX,
    ADMIN_SCHEDULED_RESCHEDULE_CALLBACK_PREFIX,
    ADMIN_SCHEDULED_TOGGLE_CALLBACK_PREFIX,
    getScheduledBroadcastDetailKeyboard,
    getScheduledBroadcastsKeyboard,
} from '../keyboards/admin.keyboards';
import {
    getAdminBranchDeactivateConfirmKeyboard,
    getAdminBranchDetailKeyboard,
    getAdminBranchesKeyboard,
} from '../keyboards/branch.keyboards';
import { getMainKeyboardByLocale } from '../keyboards';
import {
    ADMIN_PROMOTION_ARCHIVE_CALLBACK_PREFIX,
    ADMIN_PROMOTION_DETAIL_CALLBACK_PREFIX,
    ADMIN_PROMOTION_IMAGE_REMOVE_CALLBACK_PREFIX,
    ADMIN_PROMOTION_PAGE_CALLBACK_PREFIX,
    ADMIN_PROMOTION_TOGGLE_CALLBACK_PREFIX,
} from '../keyboards/campaign.keyboards';
import { MessageTemplateService } from '../services/message-template.service';
import { i18n } from '../i18n';
import { logger } from '../utils/logger';
import { isCallbackQueryExpiredError, isMessageToDeleteNotFoundError } from '../utils/telegram/telegram-errors';
import { formatUzPhone } from '../utils/uz-phone.util';
import { formatBranchDetails } from '../utils/branch.util';
import {
    showAdminPromotionDetailCard,
    showAdminPromotionsList,
} from '../conversations/admin-campaign.conversation';
import {
    showAdminTemplateDetailCard,
    showAdminTemplatesList,
} from '../conversations/admin-template.conversation';
import {
    ADMIN_TEMPLATE_DETAIL_CALLBACK_PREFIX,
    ADMIN_TEMPLATE_DELETE_CALLBACK_PREFIX,
    ADMIN_TEMPLATE_TOGGLE_CALLBACK_PREFIX,
} from '../keyboards/template.keyboards';
import { MessageTemplateEditableField } from '../types/context';
import { escapeHtml } from '../utils/telegram/telegram-rich-text.util';
import {
    ADMIN_FAQ_DELETE_CALLBACK_PREFIX,
    ADMIN_FAQ_DELETE_CANCEL_CALLBACK_PREFIX,
    ADMIN_FAQ_DELETE_CONFIRM_CALLBACK_PREFIX,
    ADMIN_FAQ_DETAIL_CALLBACK_PREFIX,
    ADMIN_FAQ_PAGE_CALLBACK_PREFIX,
    getAdminFaqDeleteConfirmKeyboard,
    getAdminFaqDetailKeyboard,
    getAdminFaqListKeyboard,
} from '../keyboards/faq.keyboards';
import { FaqService } from '../services/faq/faq.service';
import { getFaqAgentToken } from '../utils/faq/faq-match.util';
import { FaqRecord } from '../types/faq.types';
import { formatDateTimeForLocale } from '../utils/time/tashkent-time.util';
import {
    ScheduledBroadcast,
    ScheduledBroadcastWeekDay,
} from '../types/support.types';
import { normalizeNumberArray, getOccurrencesLabel } from '../utils/scheduled-broadcast.util';

/**
 * Check if user is an admin
 */
const requireAdmin = async (ctx: BotContext): Promise<boolean> => {
    try {
        const user = await UserService.getUserByTelegramId(ctx.from!.id);
        if (!user?.is_admin) {
            const locale = getLocale(ctx);
            await ctx.reply(i18n.t(locale, 'admin_access_denied'));
            return false;
        }
        return true;
    } catch (error) {
        logger.error('Error in requireAdmin:', error);
        return false;
    }
};

/**
 * Get locale from context or session
 */
const getLocale = (ctx: BotContext): string => {
    return ctx.session?.__language_code || 'uz';
};

const adminAction = (name: string, action: (ctx: BotContext, locale: string) => Promise<void>) =>
    async (ctx: BotContext) => {
        if (!await requireAdmin(ctx)) return;
        const locale = getLocale(ctx);
        try {
            await action(ctx, locale);
        } catch (error) {
            logger.error(`Error in ${name}:`, error);
            await ctx.reply(i18n.t(locale, 'admin_error'));
        }
    };

const cleanupCallbackMessage = async (ctx: BotContext) => {
    if (!ctx.callbackQuery) {
        return;
    }

    await ctx.answerCallbackQuery().catch((err) => {
        if (!isCallbackQueryExpiredError(err)) throw err;
    });
    await ctx.deleteMessage().catch((err) => {
        if (!isMessageToDeleteNotFoundError(err)) throw err;
    });
};

const SCHEDULE_WEEKDAY_KEYS: Record<ScheduledBroadcastWeekDay, string> = {
    0: 'weekday_sunday',
    1: 'weekday_monday',
    2: 'weekday_tuesday',
    3: 'weekday_wednesday',
    4: 'weekday_thursday',
    5: 'weekday_friday',
    6: 'weekday_saturday',
};

const getScheduledBroadcastDescription = (
    locale: string,
    item: ScheduledBroadcast,
): string => {
    const weekDays = normalizeNumberArray(
        item.week_days ?? (
            item.week_day === null || item.week_day === undefined ? [] : [item.week_day]
        ),
    ) as ScheduledBroadcastWeekDay[];
    const monthDays = normalizeNumberArray(item.month_days);
    return i18n.t(locale, `schedule_summary_${item.schedule_type || 'weekly'}`, {
        time: item.scheduled_time,
        date: item.scheduled_date || item.start_date || '',
        weekday: weekDays[0] === undefined ? '' : i18n.t(locale, SCHEDULE_WEEKDAY_KEYS[weekDays[0]]),
        weekday2: weekDays[1] === undefined ? '' : i18n.t(locale, SCHEDULE_WEEKDAY_KEYS[weekDays[1]]),
        day: item.schedule_type === 'monthly_weekday'
            ? getOccurrencesLabel(locale, monthDays)
            : monthDays[0]?.toString() || '',
        day2: monthDays[1]?.toString() || '',
    });
};

const buildScheduledBroadcastDetailText = (
    locale: string,
    item: ScheduledBroadcast,
): string => {
    const status = i18n.t(
        locale,
        item.is_active ? 'admin_scheduled_status_active' : 'admin_scheduled_status_inactive',
    );
    const target = item.target_type === 'all'
        ? i18n.t(locale, 'admin_broadcast_all')
        : i18n.t(locale, 'admin_scheduled_single_target', {
            id: String(item.target_user_id || '-'),
        });
    const message = (item.message_text || i18n.t(locale, 'admin_scheduled_photo_only')).slice(0, 500);

    return [
        i18n.t(locale, 'admin_scheduled_detail_header', { id: String(item.id) }),
        '',
        `${i18n.t(locale, 'admin_scheduled_status_label')}: <b>${escapeHtml(status)}</b>`,
        `${i18n.t(locale, 'admin_scheduled_target_label')}: ${escapeHtml(target)}`,
        `${i18n.t(locale, 'admin_scheduled_schedule_label')}: ${escapeHtml(getScheduledBroadcastDescription(locale, item))}`,
        `${i18n.t(locale, 'admin_scheduled_last_run_label')}: ${escapeHtml(formatDateTimeForLocale(item.last_run_at, locale))}`,
        `${i18n.t(locale, 'admin_scheduled_has_photo_label')}: ${item.photo_file_id ? i18n.t(locale, 'admin_yes') : i18n.t(locale, 'admin_no')}`,
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_scheduled_message_label'))}</b>`,
        escapeHtml(message),
    ].join('\n');
};

const showScheduledBroadcastsList = async (
    ctx: BotContext,
    locale: string,
    page: number = 1,
) => {
    const result = await BroadcastService.listScheduledBroadcasts(page);
    const lines = [i18n.t(locale, 'admin_scheduled_list_header')];

    if (result.total === 0) {
        lines.push('', i18n.t(locale, 'admin_scheduled_empty'));
    } else {
        lines.push('');
        result.items.forEach((item) => {
            const status = item.is_active ? '🟢' : '⚫';
            lines.push(
                `${status} <b>#${item.id}</b> ${escapeHtml(getScheduledBroadcastDescription(locale, item))}`,
            );
        });
    }

    await ctx.reply(lines.join('\n'), {
        parse_mode: 'HTML',
        reply_markup: getScheduledBroadcastsKeyboard(
            result.items,
            result.page,
            result.totalPages,
            locale,
        ),
    });
};

const showScheduledBroadcastDetail = async (
    ctx: BotContext,
    locale: string,
    id: number,
) => {
    const item = await BroadcastService.getScheduledBroadcastById(id);
    if (!item) {
        await ctx.reply(i18n.t(locale, 'admin_scheduled_not_found'));
        await showScheduledBroadcastsList(ctx, locale);
        return;
    }

    const text = buildScheduledBroadcastDetailText(locale, item);
    const replyMarkup = getScheduledBroadcastDetailKeyboard(item.id, item.is_active, locale);

    if (item.photo_file_id) {
        try {
            await ctx.replyWithPhoto(item.photo_file_id, {
                caption: text,
                parse_mode: 'HTML',
                reply_markup: replyMarkup,
            });
            return;
        } catch (error) {
            logger.warn(`Could not preview scheduled broadcast photo ${item.id}`, error);
        }
    }

    await ctx.reply(text, {
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
    });
};

const ADMIN_FAQ_PAGE_SIZE = 10;

const getFaqQuestionByLocale = (faq: FaqRecord, locale: string) => {
    if (locale === 'ru') {
        return faq.question_ru || faq.question_uz || faq.question_en;
    }

    return faq.question_uz || faq.question_ru || faq.question_en;
};

const buildAdminFaqListText = (
    locale: string,
    faqs: FaqRecord[],
    page: number,
    total: number,
) => {
    const lines = [`<b>${escapeHtml(i18n.t(locale, 'admin_faq_section_header'))}</b>`];

    if (total === 0) {
        lines.push('');
        lines.push(escapeHtml(i18n.t(locale, 'admin_faq_empty_list')));
        return lines.join('\n');
    }

    const start = (page - 1) * ADMIN_FAQ_PAGE_SIZE + 1;
    const end = start + faqs.length - 1;

    lines.push('');
    lines.push(`<b>${escapeHtml(i18n.t(locale, 'admin_faq_list_hint', { start, end, total }))}</b>`);
    lines.push('');

    faqs.forEach((faq, index) => {
        const itemNumber = start + index;
        const markers = faq.agent_enabled ? '🤖' : '💬';
        lines.push(`<b>${itemNumber}.</b> ${markers} ${escapeHtml(getFaqQuestionByLocale(faq, locale))}`);

        if (index !== faqs.length - 1) {
            lines.push('');
        }
    });

    return lines.join('\n');
};

const buildAdminFaqDetailText = (locale: string, faq: FaqRecord) => {
    const agentToken = getFaqAgentToken(faq, faq.agent_token || null);
    const agentStatus = agentToken
        ? i18n.t(locale, 'admin_faq_agent_status_enabled')
        : i18n.t(locale, 'admin_faq_agent_status_disabled');
    const statusLabel = faq.status === 'published'
        ? i18n.t(locale, 'admin_faq_status_published')
        : i18n.t(locale, 'admin_faq_status_draft');

    return [
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_title'))}</b>`,
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_status'))}</b>`,
        escapeHtml(statusLabel),
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_question_uz'))}</b>`,
        escapeHtml(faq.question_uz),
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_question_ru'))}</b>`,
        escapeHtml(faq.question_ru),
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_question_en'))}</b>`,
        escapeHtml(faq.question_en),
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_answer_uz'))}</b>`,
        escapeHtml(faq.answer_uz),
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_answer_ru'))}</b>`,
        escapeHtml(faq.answer_ru),
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_answer_en'))}</b>`,
        escapeHtml(faq.answer_en),
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_agent_status'))}</b>`,
        escapeHtml(agentStatus),
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_agent_token'))}</b>`,
        escapeHtml(agentToken || i18n.t(locale, 'admin_faq_agent_token_empty')),
        '',
        `<b>${escapeHtml(i18n.t(locale, 'admin_faq_detail_updated_at'))}</b>`,
        escapeHtml(formatDateTimeForLocale(faq.updated_at, locale)),
    ].join('\n');
};

export const showAdminFaqList = async (
    ctx: BotContext,
    locale: string,
    page: number,
) => {
    const hasDraft = Boolean(await FaqService.getLockedDraftForAdmin(ctx.from!.id));
    const result = await FaqService.listPublishedFaqs(page, ADMIN_FAQ_PAGE_SIZE);

    ctx.session.adminFaqListPage = result.page;

    await ctx.reply(buildAdminFaqListText(locale, result.items, result.page, result.total), {
        parse_mode: 'HTML',
        reply_markup: getAdminFaqListKeyboard(
            result.items,
            result.page,
            result.totalPages,
            locale,
            {
                hasDraft,
                total: result.total,
                pageSize: result.pageSize,
            },
        ),
    });
};

export const showAdminFaqDetailCard = async (
    ctx: BotContext,
    locale: string,
    faqId: number,
) => {
    const hasDraft = Boolean(await FaqService.getLockedDraftForAdmin(ctx.from!.id));
    const faq = await FaqService.getPublishedFaqById(faqId);

    if (!faq) {
        await ctx.reply(i18n.t(locale, 'admin_faq_not_found'));
        await showAdminFaqList(ctx, locale, ctx.session.adminFaqListPage || 1);
        return;
    }

    await ctx.reply(buildAdminFaqDetailText(locale, faq), {
        parse_mode: 'HTML',
        reply_markup: getAdminFaqDetailKeyboard(faq, locale, { hasDraft }),
    });
};

/**
 * Admin panel menu handler
 */
export const adminMenuHandler = adminAction('adminMenuHandler', async (ctx, locale) => {
    await ctx.reply(
        i18n.t(locale, 'admin_menu_header'),
        { reply_markup: getAdminMenuKeyboard(locale) }
    );
});

/**
 * Admin users list handler
 */
export const adminUsersHandler = adminAction('adminUsersHandler', async (ctx, locale) => {
    const page = 1;

    await showUsersList(ctx, page, locale);
});

/**
 * Admin users pagination handler
 */
export const adminUsersPaginationHandler = adminAction('adminUsersPaginationHandler', async (ctx, locale) => {
    const callbackData = ctx.callbackQuery?.data || '';
    const page = parseInt(callbackData.split(':')[1], 10) || 1;

    await ctx.answerCallbackQuery().catch((err) => {
        if (!isCallbackQueryExpiredError(err)) throw err;
    });
    await showUsersList(ctx, page, locale, true);
});

/**
 * Show users list with pagination
 */
const showUsersList = async (
    ctx: BotContext,
    page: number,
    locale: string,
    edit: boolean = false
) => {
    try {
        const result = await AdminService.getUsers(page, 10, { isAdmin: false });

        let message = `${i18n.t(locale, 'admin_users_header')}\n\n`;

        result.data.forEach((user, index) => {
            const num = (page - 1) * 10 + index + 1;
            const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || i18n.t(locale, 'admin_unknown_user');
            const phone = formatUzPhone(user.phone_number);
            const banned = user.is_support_banned ? ' 🚫' : '';

            message += `${num}. <b>${escapeHtml(name)}</b>${banned}\n`;
            message += `   📱 ${escapeHtml(phone)}\n`;
            message += `   🆔 <code>${escapeHtml(user.telegram_id.toString())}</code>\n\n`;
        });

        message += i18n.t(locale, 'admin_users_footer', {
            current: page.toString(),
            total: result.totalPages.toString(),
            count: result.total.toString(),
        });

        const keyboard = getAdminUsersKeyboard(page, result.totalPages, locale);

        if (edit && ctx.callbackQuery) {
            await ctx.editMessageText(message, {
                reply_markup: keyboard,
                parse_mode: 'HTML',
            }).catch((err) => {
                if (!isMessageToDeleteNotFoundError(err)) throw err;
            });
        } else {
            await ctx.reply(message, {
                reply_markup: keyboard,
                parse_mode: 'HTML',
            });
        }
    } catch (error) {
        logger.error('Error in showUsersList:', error);
        await ctx.reply(i18n.t(locale, 'admin_error'));
    }
};

const showBranchesList = async (
    ctx: BotContext,
    locale: string,
    edit: boolean = false
) => {
    try {
        const branches = await BranchService.listAll();
        let message = `${i18n.t(locale, 'admin_branches_header')}\n\n`;

        if (branches.length === 0) {
            message += i18n.t(locale, 'admin_branches_empty');
        } else {
            branches.forEach((branch, index) => {
                const statusKey = branch.is_active
                    ? 'admin_branch_status_active'
                    : 'admin_branch_status_inactive';

                message += `${index + 1}. ${branch.name}\n`;
                message += `   ${i18n.t(locale, 'admin_branch_status_label')}: ${i18n.t(locale, statusKey)}\n`;
                message += `   ${i18n.t(locale, 'branch_work_time_label')}: ${branch.work_start_time || '--:--'}-${branch.work_end_time || '--:--'}\n\n`;
            });
        }

        const keyboard = getAdminBranchesKeyboard(branches, locale);

        if (edit && ctx.callbackQuery) {
            await ctx.editMessageText(message, { reply_markup: keyboard });
        } else {
            await ctx.reply(message, { reply_markup: keyboard });
        }
    } catch (error) {
        logger.error('Error in showBranchesList:', error);
        await ctx.reply(i18n.t(locale, 'admin_error'));
    }
};

/**
 * Admin user detail handler
 */
export const adminUserDetailHandler = adminAction('adminUserDetailHandler', async (ctx, locale) => {
    const callbackData = ctx.callbackQuery?.data || '';
    const telegramId = parseInt(callbackData.split(':')[1], 10);

    await ctx.answerCallbackQuery().catch((err) => {
        if (!isCallbackQueryExpiredError(err)) throw err;
    });

    const user = await AdminService.getUserDetails(telegramId);

    if (!user) {
        await ctx.reply(i18n.t(locale, 'admin_user_not_found'));
        return;
    }

    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Unknown';

    let message = `${i18n.t(locale, 'admin_user_detail_header')}\n\n`;
    message += `👤 <b>${escapeHtml(name)}</b>\n`;
    message += `🆔 Telegram: <code>${escapeHtml(user.telegram_id.toString())}</code>\n`;
    message += `📱 ${i18n.t(locale, 'admin_phone')}: ${escapeHtml(formatUzPhone(user.phone_number))}\n`;
    message += `💼 SAP: ${escapeHtml(user.sap_card_code || '-')}\n`;
    message += `🌐 ${i18n.t(locale, 'admin_language')}: ${escapeHtml(user.language_code?.toUpperCase() || 'UZ')}\n`;
    message += `👑 ${i18n.t(locale, 'admin_is_admin')}: ${user.is_admin ? i18n.t(locale, 'admin_yes') : i18n.t(locale, 'admin_no')}\n`;
    message += `🚫 ${i18n.t(locale, 'admin_support_banned')}: ${user.is_support_banned ? i18n.t(locale, 'admin_yes') : i18n.t(locale, 'admin_no')}\n`;
    message += `📅 ${i18n.t(locale, 'admin_registered')}: ${new Date(user.created_at).toLocaleDateString('uz-UZ')}\n`;

    const keyboard = getAdminUserDetailKeyboard(
        telegramId,
        user.is_support_banned || false,
        locale
    );

    await ctx.editMessageText(message, {
        reply_markup: keyboard,
        parse_mode: 'HTML',
    }).catch((err) => {
        if (!isMessageToDeleteNotFoundError(err)) throw err;
    });
});

const changeSupportBan = (banned: boolean) => async (ctx: BotContext) => {
    if (!await requireAdmin(ctx)) return;
    const locale = getLocale(ctx);
    const alert = (key: string) =>
        ctx.answerCallbackQuery({ text: i18n.t(locale, key), show_alert: true }).catch((err) => {
            if (!isCallbackQueryExpiredError(err)) throw err;
        });
    try {
        const id = Number(ctx.callbackQuery?.data?.split(':')[1]);
        if (!await AdminService.banUserFromSupport(id, banned)) {
            await alert('admin_action_failed');
            return;
        }
        await alert(banned ? 'admin_user_blocked' : 'admin_user_unblocked');
        await adminUserDetailHandler(ctx);
    } catch (error) {
        logger.error('Support ban update failed', error);
        await alert('admin_error');
    }
};

export const adminBlockSupportHandler = changeSupportBan(true);
export const adminUnblockSupportHandler = changeSupportBan(false);

/**
 * Admin statistics handler
 */
export const adminStatsHandler = adminAction('adminStatsHandler', async (ctx, locale) => {
    const userStats = await AdminService.getUserStats();
    const ticketStats = await SupportService.getTicketStats();

    let message = `${i18n.t(locale, 'admin_stats_header')}\n\n`;

    // User statistics
    message += `📊 <b>${i18n.t(locale, 'admin_stats_users')}</b>\n`;
    message += `├ ${i18n.t(locale, 'admin_stats_total')}: ${userStats.total}\n`;
    message += `├ ${i18n.t(locale, 'admin_stats_admins')}: ${userStats.admins}\n`;
    message += `├ ${i18n.t(locale, 'admin_stats_with_sap')}: ${userStats.withSapCode}\n`;
    message += `└ ${i18n.t(locale, 'admin_stats_support_banned')}: ${userStats.supportBanned}\n\n`;

    // Ticket statistics
    message += `🎫 <b>${i18n.t(locale, 'admin_stats_tickets')}</b>\n`;
    message += `├ ${i18n.t(locale, 'admin_stats_total')}: ${ticketStats.total}\n`;
    message += `├ 🔵 ${i18n.t(locale, 'admin_stats_open')}: ${ticketStats.open}\n`;
    message += `├ 🟢 ${i18n.t(locale, 'admin_stats_replied')}: ${ticketStats.replied}\n`;
    message += `└ ⚫ ${i18n.t(locale, 'admin_stats_closed')}: ${ticketStats.closed}\n`;

    await ctx.reply(message, { parse_mode: 'HTML' });
});

export const adminBranchesHandler = adminAction('adminBranchesHandler', async (ctx, locale) => {
    if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery();
    }

    await showBranchesList(ctx, locale, Boolean(ctx.callbackQuery));
});

export const adminBranchDetailHandler = adminAction('adminBranchDetailHandler', async (ctx, locale) => {
    const callbackData = ctx.callbackQuery?.data || '';
    const branchId = callbackData.split(':')[1];

    await ctx.answerCallbackQuery();

    const branch = await BranchService.getById(branchId);

    if (!branch) {
        await ctx.reply(i18n.t(locale, 'admin_branch_not_found'));
        return;
    }

    await ctx.editMessageText(
        `${i18n.t(locale, 'admin_branch_detail_header')}\n\n${formatBranchDetails(branch, locale, { includeStatus: true })}`,
        { reply_markup: getAdminBranchDetailKeyboard(branch.id, branch.is_active, locale) }
    );
});

export const adminBranchCreateHandler = adminAction('adminBranchCreateHandler', async (ctx) => {
    if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery();
        await ctx.deleteMessage().catch(() => { });
    }

    await ctx.conversation.exitAll();
    await ctx.conversation.enter('adminAddBranchConversation');
});

export const adminBranchDeactivateConfirmHandler = adminAction('adminBranchDeactivateConfirmHandler', async (ctx, locale) => {
    const callbackData = ctx.callbackQuery?.data || '';
    const branchId = callbackData.split(':')[1];

    await ctx.answerCallbackQuery();

    const branch = await BranchService.getById(branchId);

    if (!branch) {
        await ctx.reply(i18n.t(locale, 'admin_branch_not_found'));
        return;
    }

    await ctx.editMessageText(
        i18n.t(locale, 'admin_branch_deactivate_confirm', { name: branch.name }),
        { reply_markup: getAdminBranchDeactivateConfirmKeyboard(branch.id, locale) }
    );
});

export const adminBranchDeactivateHandler = async (ctx: BotContext) => {
    try {
        if (!await requireAdmin(ctx)) return;

        const locale = getLocale(ctx);
        const callbackData = ctx.callbackQuery?.data || '';
        const branchId = callbackData.split(':')[1];

        const updated = await BranchService.markInactive(branchId);

        await ctx.answerCallbackQuery({
            text: updated ? i18n.t(locale, 'admin_branch_deactivated') : i18n.t(locale, 'admin_action_failed'),
            show_alert: !updated,
        });

        await showBranchesList(ctx, locale, true);
    } catch (error) {
        logger.error('Error in adminBranchDeactivateHandler:', error);
        const locale = getLocale(ctx);
        await ctx.answerCallbackQuery({ text: i18n.t(locale, 'admin_error'), show_alert: true });
    }
};

/**
 * Admin export handler
 */
export const adminExportHandler = async (ctx: BotContext) => {
    try {
        if (!await requireAdmin(ctx)) return;

        const locale = getLocale(ctx);
        const adminId = ctx.from!.id;

        // Check rate limit
        const canExport = await ExportService.checkRateLimit(adminId);

        if (!canExport) {
            const remaining = await ExportService.getRateLimitRemaining(adminId);
            const minutes = Math.ceil(remaining / 60);
            await ctx.reply(i18n.t(locale, 'admin_export_rate_limit', { minutes: minutes.toString() }));
            return;
        }

        // Send "generating" message
        const statusMsg = await ctx.reply(i18n.t(locale, 'admin_export_generating'));

        await ExportService.exportUsersToExcel(async (path) => {
            await ctx.api.deleteMessage(ctx.chat!.id, statusMsg.message_id).catch((err) => {
                if (!isMessageToDeleteNotFoundError(err)) throw err;
            });
            const fileName = `users_${new Date().toISOString().slice(0, 10)}.xlsx`;
            await ctx.replyWithDocument(new InputFile(path, fileName), {
                caption: i18n.t(locale, 'admin_export_ready'),
            });
        });

        logger.info(`Admin ${adminId} exported users to Excel`);

    } catch (error) {
        logger.error('Export error:', error);
        const locale = getLocale(ctx);
        await ctx.reply(i18n.t(locale, 'admin_export_error'));
    }
};

const adminConversation = (
    name: string,
    setTarget?: (ctx: BotContext, id: number, field: string) => void,
) => adminAction(name, async (ctx, locale) => {
    const [, id, field] = ctx.callbackQuery?.data?.split(':') || [];
    if (setTarget && (!Number(id) || !field)) {
        await ctx.answerCallbackQuery({ text: i18n.t(locale, 'admin_error'), show_alert: true }).catch(() => undefined);
        return;
    }
    await cleanupCallbackMessage(ctx);
    setTarget?.(ctx, Number(id), field);
    await ctx.conversation.exitAll();
    await ctx.conversation.enter(name);
});

export const adminCampaignPromotionsHandler = adminAction('adminCampaignPromotionsHandler', async (ctx, locale) => {
    ctx.session.adminPromotionListPage = 1;
    await showAdminPromotionsList(ctx, locale, 1);
});

export const adminPromotionPageHandler = adminAction('adminPromotionPageHandler', async (ctx, locale) => {
    const page = Number(ctx.callbackQuery?.data?.slice(ADMIN_PROMOTION_PAGE_CALLBACK_PREFIX.length) || 1) || 1;
    await cleanupCallbackMessage(ctx);
    await showAdminPromotionsList(ctx, locale, page);
});

export const adminPromotionDetailHandler = adminAction('adminPromotionDetailHandler', async (ctx, locale) => {
    const promotionId = Number(ctx.callbackQuery?.data?.slice(ADMIN_PROMOTION_DETAIL_CALLBACK_PREFIX.length) || 0);
    await cleanupCallbackMessage(ctx);
    await showAdminPromotionDetailCard(ctx, locale, promotionId);
});

export const adminPromotionBackToListHandler = adminAction('adminPromotionBackToListHandler', async (ctx, locale) => {
    const page = ctx.session.adminPromotionListPage || 1;
    await cleanupCallbackMessage(ctx);
    await showAdminPromotionsList(ctx, locale, page);
});

export const adminPromotionCreateHandler = adminConversation('adminPromotionCreateConversation');

export const adminPromotionEditHandler = adminConversation('adminPromotionEditConversation', (ctx, promotionId, field) => {
    ctx.session.adminPromotionEditTarget = { promotionId, field: field as PromotionEditableField };
});

export const adminPromotionToggleHandler = adminAction('adminPromotionToggleHandler', async (ctx, locale) => {
    const promotionId = Number(ctx.callbackQuery?.data?.slice(ADMIN_PROMOTION_TOGGLE_CALLBACK_PREFIX.length) || 0);
    const promotion = await PromotionService.getPromotionForAdmin(promotionId);

    if (!promotion) {
        await ctx.answerCallbackQuery({ text: i18n.t(locale, 'campaign_promotion_not_found'), show_alert: true }).catch(() => undefined);
        return;
    }

    await cleanupCallbackMessage(ctx);
    await PromotionService.setPromotionActiveState(promotionId, !promotion.is_active);
    await ctx.reply(i18n.t(locale, 'admin_campaign_status_updated'));
    await showAdminPromotionDetailCard(ctx, locale, promotionId);
});

export const adminPromotionArchiveHandler = adminAction('adminPromotionArchiveHandler', async (ctx, locale) => {
    const promotionId = Number(ctx.callbackQuery?.data?.slice(ADMIN_PROMOTION_ARCHIVE_CALLBACK_PREFIX.length) || 0);
    const archived = await PromotionService.archivePromotion(promotionId);

    await cleanupCallbackMessage(ctx);

    if (!archived) {
        await ctx.reply(i18n.t(locale, 'campaign_promotion_not_found'), {
            reply_markup: getAdminMenuKeyboard(locale),
        });
        return;
    }

    await ctx.reply(i18n.t(locale, 'admin_campaign_promotion_archived'));
    await showAdminPromotionsList(ctx, locale, ctx.session.adminPromotionListPage || 1);
});

export const adminPromotionImageRemoveHandler = adminAction('adminPromotionImageRemoveHandler', async (ctx, locale) => {
    const promotionId = Number(ctx.callbackQuery?.data?.slice(ADMIN_PROMOTION_IMAGE_REMOVE_CALLBACK_PREFIX.length) || 0);
    const updated = await PromotionService.removePromotionImage(promotionId);

    await cleanupCallbackMessage(ctx);

    if (!updated) {
        await ctx.reply(i18n.t(locale, 'campaign_promotion_not_found'), {
            reply_markup: getAdminMenuKeyboard(locale),
        });
        return;
    }

    await ctx.reply(i18n.t(locale, 'admin_campaign_image_removed'));
    await showAdminPromotionDetailCard(ctx, locale, promotionId);
});

export const adminCampaignTemplatesHandler = adminAction('adminCampaignTemplatesHandler', async (ctx, locale) => {

    await cleanupCallbackMessage(ctx);

    await showAdminTemplatesList(ctx, locale);
});

export const adminTemplateDetailHandler = adminAction('adminTemplateDetailHandler', async (ctx, locale) => {
    const templateId = Number(ctx.callbackQuery?.data?.slice(ADMIN_TEMPLATE_DETAIL_CALLBACK_PREFIX.length) || 0);
    await cleanupCallbackMessage(ctx);
    await showAdminTemplateDetailCard(ctx, locale, templateId);
});

export const adminTemplateBackToListHandler = adminCampaignTemplatesHandler;

export const adminTemplateCreateHandler = adminConversation('adminTemplateCreateConversation');

export const adminTemplateEditHandler = adminConversation('adminTemplateEditConversation', (ctx, templateId, field) => {
    ctx.session.adminTemplateEditTarget = { templateId, field: field as MessageTemplateEditableField };
});

export const adminTemplateToggleHandler = adminAction('adminTemplateToggleHandler', async (ctx, locale) => {
    const templateId = Number(ctx.callbackQuery?.data?.slice(ADMIN_TEMPLATE_TOGGLE_CALLBACK_PREFIX.length) || 0);
    const template = await MessageTemplateService.getById(templateId);

    if (!template) {
        await ctx.answerCallbackQuery({ text: i18n.t(locale, 'admin_error'), show_alert: true }).catch(() => undefined);
        return;
    }

    await cleanupCallbackMessage(ctx);
    await MessageTemplateService.setTemplateActiveState(templateId, !template.is_active);
    await ctx.reply(i18n.t(locale, 'admin_template_status_updated'));
    await showAdminTemplateDetailCard(ctx, locale, templateId);
});

export const adminTemplateDeleteHandler = adminAction('adminTemplateDeleteHandler', async (ctx, locale) => {
    const templateId = Number(ctx.callbackQuery?.data?.slice(ADMIN_TEMPLATE_DELETE_CALLBACK_PREFIX.length) || 0);

    const deleted = await MessageTemplateService.delete(templateId);
    await cleanupCallbackMessage(ctx);

    if (deleted) {
        await ctx.reply(i18n.t(locale, 'admin_template_deleted'));
    } else {
         await ctx.reply(i18n.t(locale, 'admin_error'));
    }

    await showAdminTemplatesList(ctx, locale);
});

export const adminTemplatePageHandler = adminCampaignTemplatesHandler;

export const adminFaqSectionHandler = adminAction('adminFaqSectionHandler', async (ctx, locale) => {
    await cleanupCallbackMessage(ctx);

    await showAdminFaqList(ctx, locale, 1);
});

export const adminFaqPageHandler = adminAction('adminFaqPageHandler', async (ctx, locale) => {
    const page = Number(ctx.callbackQuery?.data?.slice(ADMIN_FAQ_PAGE_CALLBACK_PREFIX.length) || 1) || 1;

    await cleanupCallbackMessage(ctx);
    await showAdminFaqList(ctx, locale, page);
});

export const adminFaqDetailHandler = adminAction('adminFaqDetailHandler', async (ctx, locale) => {
    const faqId = Number(ctx.callbackQuery?.data?.slice(ADMIN_FAQ_DETAIL_CALLBACK_PREFIX.length) || 0);

    await cleanupCallbackMessage(ctx);
    await showAdminFaqDetailCard(ctx, locale, faqId);
});

export const adminFaqBackToListHandler = adminAction('adminFaqBackToListHandler', async (ctx, locale) => {
    await cleanupCallbackMessage(ctx);
    await showAdminFaqList(ctx, locale, ctx.session.adminFaqListPage || 1);
});

export const adminFaqCreateHandler = adminConversation('adminFaqCreateConversation');

export const adminFaqResumeHandler = adminAction('adminFaqResumeHandler', async (ctx, locale) => {
    const draft = await FaqService.getLockedDraftForAdmin(ctx.from!.id);
    if (!draft) {
        await ctx.reply(i18n.t(locale, 'admin_faq_no_draft_to_resume'), {
            reply_markup: getAdminMenuKeyboard(locale),
        });
        return;
    }

    await cleanupCallbackMessage(ctx);

    await ctx.conversation.exitAll();
    await ctx.conversation.enter('adminFaqCreateConversation');
});

export const adminFaqEditHandler = adminConversation('adminFaqEditConversation', (ctx, faqId, field) => {
    ctx.session.adminFaqEditTarget = { faqId, field: field as FaqEditableField };
});

export const adminFaqDeleteHandler = adminAction('adminFaqDeleteHandler', async (ctx, locale) => {
    const faqId = Number(ctx.callbackQuery?.data?.slice(ADMIN_FAQ_DELETE_CALLBACK_PREFIX.length) || 0);
    const faq = await FaqService.getPublishedFaqById(faqId);

    if (!faq) {
        await ctx.answerCallbackQuery({ text: i18n.t(locale, 'admin_faq_not_found'), show_alert: true }).catch(() => undefined);
        return;
    }

    await cleanupCallbackMessage(ctx);
    await ctx.reply(
        i18n.t(locale, 'admin_faq_delete_confirm_text', {
            question: escapeHtml(getFaqQuestionByLocale(faq, locale)),
        }),
        {
            reply_markup: getAdminFaqDeleteConfirmKeyboard(faq.id, locale),
        },
    );
});

export const adminFaqDeleteConfirmHandler = adminAction('adminFaqDeleteConfirmHandler', async (ctx, locale) => {
    const faqId = Number(ctx.callbackQuery?.data?.slice(ADMIN_FAQ_DELETE_CONFIRM_CALLBACK_PREFIX.length) || 0);
    const deleted = await FaqService.deletePublishedFaq(faqId);

    await cleanupCallbackMessage(ctx);
    await ctx.reply(deleted ? i18n.t(locale, 'admin_faq_deleted') : i18n.t(locale, 'admin_faq_not_found'));
    await showAdminFaqList(ctx, locale, ctx.session.adminFaqListPage || 1);
});

export const adminFaqDeleteCancelHandler = adminAction('adminFaqDeleteCancelHandler', async (ctx, locale) => {
    const faqId = Number(ctx.callbackQuery?.data?.slice(ADMIN_FAQ_DELETE_CANCEL_CALLBACK_PREFIX.length) || 0);

    await cleanupCallbackMessage(ctx);
    await ctx.reply(i18n.t(locale, 'admin_faq_delete_cancelled'));
    await showAdminFaqDetailCard(ctx, locale, faqId);
});

/**
 * Admin back to menu handler
 */
export const adminBackToMenuHandler = async (ctx: BotContext) => {
    try {
        const locale = getLocale(ctx);

        if (ctx.callbackQuery) {
            await ctx.answerCallbackQuery().catch((err) => {
                if (!isCallbackQueryExpiredError(err)) throw err;
            });
            await ctx.deleteMessage().catch((err) => {
                if (!isMessageToDeleteNotFoundError(err)) throw err;
            });
        }

        await ctx.reply(
            i18n.t(locale, 'admin_menu_header'),
            { reply_markup: getAdminMenuKeyboard(locale) }
        );
    } catch (error) {
        logger.error('Error in adminBackToMenuHandler:', error);
        const locale = getLocale(ctx);
        await ctx.reply(i18n.t(locale, 'admin_error'));
    }
};

/**
 * Admin back to main menu handler (exit admin panel)
 */
export const adminBackToMainMenuHandler = async (ctx: BotContext) => {
    try {
        const locale = getLocale(ctx);

        if (ctx.callbackQuery) {
            await ctx.answerCallbackQuery().catch(() => { });
            await ctx.deleteMessage().catch(() => { });
        }

        await ctx.reply(
            i18n.t(locale, 'welcome_message'),
            { reply_markup: getMainKeyboardByLocale(locale, true, true) }
        );
    } catch (error) {
        logger.error('Error in adminBackToMainMenuHandler:', error);
        // Fallback or ignore, since it's just navigation
    }
};

/**
 * Admin search handler - initiates search conversation
 */
export const adminSearchHandler = adminAction('adminSearchHandler', async (ctx) => {
    await ctx.conversation.enter('adminSearchConversation');
});

/**
 * Admin broadcast handler - initiates broadcast conversation
 */
export const adminBroadcastHandler = adminAction('adminBroadcastHandler', async (ctx) => {
    await ctx.conversation.enter('adminBroadcastConversation');
});

export const adminScheduledBroadcastsHandler = adminAction('adminScheduledBroadcastsHandler', async (ctx, locale) => {
    await cleanupCallbackMessage(ctx);
    await showScheduledBroadcastsList(ctx, locale, 1);
});

export const adminScheduledBroadcastPageHandler = adminAction('adminScheduledBroadcastPageHandler', async (ctx, locale) => {
    const page = Number(
        ctx.callbackQuery?.data?.slice(ADMIN_SCHEDULED_PAGE_CALLBACK_PREFIX.length) || 1,
    );
    await cleanupCallbackMessage(ctx);
    await showScheduledBroadcastsList(ctx, locale, page);
});

export const adminScheduledBroadcastDetailHandler = adminAction('adminScheduledBroadcastDetailHandler', async (ctx, locale) => {
    const id = Number(
        ctx.callbackQuery?.data?.slice(ADMIN_SCHEDULED_DETAIL_CALLBACK_PREFIX.length) || 0,
    );
    await cleanupCallbackMessage(ctx);
    await showScheduledBroadcastDetail(ctx, locale, id);
});

const scheduledEdit = (prefix: string, field: 'message' | 'schedule') =>
    adminAction('scheduled broadcast ' + field, async (ctx) => {
        const id = Number(ctx.callbackQuery?.data?.slice(prefix.length) || 0);
        const item = await BroadcastService.getScheduledBroadcastById(id);
        if (!item) {
            await ctx.answerCallbackQuery({
                text: i18n.t(getLocale(ctx), 'admin_scheduled_not_found'),
                show_alert: true,
            }).catch(() => undefined);
            return;
        }

        await cleanupCallbackMessage(ctx);
        ctx.session.adminScheduledBroadcastEditTarget = { broadcastId: id, field };
        await ctx.conversation.exitAll();
        await ctx.conversation.enter('adminScheduledBroadcastEditConversation');
    });

export const adminScheduledBroadcastEditMessageHandler = scheduledEdit(
    ADMIN_SCHEDULED_EDIT_MESSAGE_CALLBACK_PREFIX, 'message',
);
export const adminScheduledBroadcastRescheduleHandler = scheduledEdit(
    ADMIN_SCHEDULED_RESCHEDULE_CALLBACK_PREFIX, 'schedule',
);

export const adminScheduledBroadcastToggleHandler = adminAction('adminScheduledBroadcastToggleHandler', async (ctx, locale) => {
    const id = Number(
        ctx.callbackQuery?.data?.slice(ADMIN_SCHEDULED_TOGGLE_CALLBACK_PREFIX.length) || 0,
    );
    const item = await BroadcastService.getScheduledBroadcastById(id);
    if (!item) {
        await ctx.answerCallbackQuery({
            text: i18n.t(locale, 'admin_scheduled_not_found'),
            show_alert: true,
        }).catch(() => undefined);
        return;
    }

    await BroadcastService.setScheduledBroadcastActive(id, !item.is_active);
    await cleanupCallbackMessage(ctx);
    await ctx.reply(i18n.t(locale, 'admin_scheduled_status_updated'));
    await showScheduledBroadcastDetail(ctx, locale, id);
});

/**
 * Admin send message to user handler
 */
export const adminSendMessageHandler = adminAction('adminSendMessageHandler', async (ctx) => {
    const callbackData = ctx.callbackQuery?.data || '';
    const telegramId = parseInt(callbackData.split(':')[1], 10);

    await ctx.answerCallbackQuery().catch((err) => {
        if (!isCallbackQueryExpiredError(err)) throw err;
    });

    // Store target user in session and enter conversation
    ctx.session.adminSendTargetUser = telegramId;
    await ctx.conversation.enter('adminSendMessageConversation');
});
