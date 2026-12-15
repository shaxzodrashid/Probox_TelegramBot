import { InlineKeyboard } from 'grammy';
import { BotContext } from '../types/context';
import type { Contract } from '../interfaces/contract.interface';
import { getMainKeyboardByLocale } from '../keyboards';
import { ContractService } from '../services/contract.service';
import { User, UserService } from '../services/user.service';
import { i18n } from '../i18n';
import { getAdminMenuKeyboard } from '../keyboards/admin.keyboards';
import { logger } from '../utils/logger';
import {
  isCallbackQueryExpiredError,
  isMessageToDeleteNotFoundError,
} from '../utils/telegram/telegram-errors';
import { formatDate, formatCurrency } from '../utils/formatting/formatter.util';
import { checkRegistrationOrPrompt } from '../utils/registration.check';
import { escapeHtml } from '../utils/telegram/telegram-rich-text.util';
import { PurchasePdfService } from '../services/purchase-pdf.service';

const PAGE_SIZE = 10;

interface PaginatedContracts {
  items: Contract[];
  currentPage: number;
  totalPages: number;
  totalItems: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

const getSapLookupIdentifiers = (user?: Pick<User, 'jshshir' | 'sap_card_code'> | null) => ({
  jshshir: user?.jshshir?.trim() || undefined,
  cardCode: user?.sap_card_code?.trim() || undefined,
});

const getDocumentTotalForDisplay = (contract: Contract) => ({
  amount: contract.totalAmount,
  currency: contract.currency,
});

/**
 * Build the contracts list message with inline keyboard
 */
const buildContractsMessage = (paginatedData: PaginatedContracts, locale: string) => {
  const { items, currentPage, totalPages, totalItems, hasNextPage, hasPrevPage } = paginatedData;

  // Build message text
  const header = i18n.t(locale, 'contracts_header') + '\n\n';

  const pageInfo =
    i18n.t(locale, 'contracts_page_info', {
      total: escapeHtml(totalItems.toString()),
      current: escapeHtml(currentPage.toString()),
      pages: escapeHtml(totalPages.toString()),
    }) + '\n\n';

  // Simple list with only item names
  let contractsList = '';
  items.forEach((contract: Contract, index: number) => {
    const number = (currentPage - 1) * PAGE_SIZE + index + 1;
    contractsList += `<b>${number}.</b> ${escapeHtml(contract.itemName)}\n`;
  });

  const text = header + pageInfo + contractsList;

  // Build inline keyboard
  const keyboard = new InlineKeyboard();

  // Add numbered detail buttons
  const BUTTONS_PER_ROW = 5;
  items.forEach((contract: Contract, index: number) => {
    const number = (currentPage - 1) * PAGE_SIZE + index + 1;
    keyboard.text(`${number}`, `contract_detail:${contract.id}`);

    if ((index + 1) % BUTTONS_PER_ROW === 0) {
      keyboard.row();
    }
  });

  if (items.length % BUTTONS_PER_ROW !== 0) {
    keyboard.row();
  }

  // Add pagination row
  const backToMenuText = i18n.t(locale, 'contracts_back_to_menu');

  if (hasPrevPage) {
    keyboard.text('⬅️', `contracts_page:${currentPage - 1}`);
  }

  keyboard.text(backToMenuText, 'back_to_menu');

  if (hasNextPage) {
    keyboard.text('➡️', `contracts_page:${currentPage + 1}`);
  }

  return { text, keyboard };
};

/**
 * Build the contract detail message
 */
const buildContractDetailMessage = async (contract: Contract, locale: string) => {
  // Find next payment (first Open installment)
  const sortedInst = [...contract.installments].sort(
    (a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
  );
  const nextPayment = sortedInst.find((inst) => inst.status === 'O');

  let text = i18n.t(locale, 'contracts_detail_header') + '\n\n';

  text += i18n.t(locale, 'contracts_partner_label', { name: escapeHtml(contract.cardName) }) + '\n';
  text += i18n.t(locale, 'contracts_product_label', { name: escapeHtml(contract.itemName) }) + '\n';
  text +=
    i18n.t(locale, 'contracts_number_label', { number: escapeHtml(contract.contractNumber) }) +
    '\n\n';

  text +=
    i18n.t(locale, 'contracts_purchase_date_label', {
      date: escapeHtml(formatDate(contract.purchaseDate)),
    }) + '\n';
  text +=
    i18n.t(locale, 'contracts_due_date_label', { date: escapeHtml(formatDate(contract.dueDate)) }) +
    '\n\n';

  const documentTotal = getDocumentTotalForDisplay(contract);

  text +=
    i18n.t(locale, 'contracts_total_amount_label', {
      amount: escapeHtml(formatCurrency(documentTotal.amount, documentTotal.currency)),
    }) + '\n';
  text +=
    i18n.t(locale, 'contracts_paid_label', {
      amount: escapeHtml(formatCurrency(contract.totalPaid, contract.totalPaidCurrency)),
    }) + '\n\n';

  if (nextPayment) {
    text += i18n.t(locale, 'contracts_next_payment_label') + '\n';
    text +=
      i18n.t(locale, 'contracts_date_label', {
        date: escapeHtml(formatDate(nextPayment.dueDate)),
      }) + '\n';
    text +=
      i18n.t(locale, 'contracts_amount_label', {
        amount: escapeHtml(formatCurrency(nextPayment.total, nextPayment.currency)),
      }) + '\n';

    const remainingForInst = nextPayment.total - nextPayment.paid;
    if (nextPayment.paid > 0) {
      text +=
        i18n.t(locale, 'contracts_payment_note_paid', {
          paid: escapeHtml(formatCurrency(nextPayment.paid, nextPayment.currency)),
          remaining: escapeHtml(formatCurrency(remainingForInst, nextPayment.currency)),
        }) + '\n';
    } else {
      text += i18n.t(locale, 'contracts_payment_note_unpaid') + '\n';
    }
  } else {
    text += i18n.t(locale, 'contracts_all_paid');
  }

  const keyboard = new InlineKeyboard();
  logger.info(
    `[CONTRACTS] Resolving purchase PDF for contract id=${contract.id}, contractNumber=${contract.contractNumber}`,
  );
  const pdfUrl = await PurchasePdfService.getPurchasePdfUrl(contract.contractNumber);

  if (pdfUrl) {
    keyboard.url(i18n.t(locale, 'contracts_download_pdf'), pdfUrl);
  }

  if (pdfUrl) {
    keyboard.row();
  }

  keyboard.text(i18n.t(locale, 'contracts_back_to_list'), 'back_to_contracts');

  return { text, keyboard };
};

/**
 * Handler for showing contracts list
 */
export const contractsHandler = async (ctx: BotContext) => {
  logger.info(`[CONTRACTS] User ${ctx.from?.id} opened contracts list`);

  // Check if user is registered, if not, prompt to register
  const user = await checkRegistrationOrPrompt(ctx);
  if (!user) return;

  const identifiers = getSapLookupIdentifiers(user);

  if (!identifiers.jshshir && !identifiers.cardCode) {
    await ctx.reply(ctx.t('contracts_no_access'));
    return;
  }

  try {
    const contracts = await ContractService.getContractsByIdentifiers(identifiers);

    if (!contracts || contracts.length === 0) {
      await ctx.reply(ctx.t('contracts_not_found'));
      return;
    }

    ctx.session.contracts = contracts; // Cache in session
    ctx.session.currentContractsPage = 1;

    const locale = (await ctx.i18n.getLocale()) || 'uz';
    const paginatedData = ContractService.paginateContracts(contracts, 1, PAGE_SIZE);
    const { text, keyboard } = buildContractsMessage(paginatedData, locale);

    await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
  } catch (err) {
    logger.error(`[CONTRACTS] Error fetching contracts for user ${ctx.from?.id}: ${err}`);
    await ctx.reply(ctx.t('contracts_error'));
  }
};

/**
 * Handler for pagination callback
 */
export const contractsPaginationHandler = async (ctx: BotContext) => {
  const callbackData = ctx.callbackQuery?.data;
  if (!callbackData) return;

  const page = parseInt(callbackData.split(':')[1], 10);
  if (isNaN(page)) return;

  logger.info(`[CONTRACTS] User ${ctx.from?.id} navigated to page ${page}`);

  const locale = (await ctx.i18n.getLocale()) || 'uz';

  let contracts = ctx.session.contracts;
  if (!contracts || contracts.length === 0) {
    const user = await UserService.getUserByTelegramId(ctx.from!.id);
    const identifiers = getSapLookupIdentifiers(user);

    if (!identifiers.jshshir && !identifiers.cardCode) {
      return ctx.answerCallbackQuery({
        text: i18n.t(locale, 'contracts_not_found_alert'),
        show_alert: true,
      });
    }

    contracts = await ContractService.getContractsByIdentifiers(identifiers);
    ctx.session.contracts = contracts;
  }

  ctx.session.currentContractsPage = page;
  const paginatedData = ContractService.paginateContracts(contracts || [], page, PAGE_SIZE);
  const { text, keyboard } = buildContractsMessage(paginatedData, locale);

  await ctx
    .editMessageText(text, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    })
    .catch((err) => {
      if (!isMessageToDeleteNotFoundError(err)) throw err;
    });
  await ctx.answerCallbackQuery().catch((err) => {
    if (!isCallbackQueryExpiredError(err)) throw err;
  });
};

/**
 * Handler for contract detail view
 */
export const contractDetailHandler = async (ctx: BotContext) => {
  const callbackData = ctx.callbackQuery?.data;
  if (!callbackData) return;

  const contractId = callbackData.split(':')[1];
  logger.info(`[CONTRACTS] User ${ctx.from?.id} requested details for contract ${contractId}`);

  const locale = (await ctx.i18n.getLocale()) || 'uz';

  let contracts = ctx.session.contracts;
  if (!contracts || contracts.length === 0) {
    logger.info(`[CONTRACTS] Session empty, refetching contracts for user ${ctx.from?.id}`);
    const user = await UserService.getUserByTelegramId(ctx.from!.id);
    const identifiers = getSapLookupIdentifiers(user);

    if (identifiers.jshshir || identifiers.cardCode) {
      contracts = await ContractService.getContractsByIdentifiers(identifiers);
      ctx.session.contracts = contracts;
    }
  }

  const contract = contracts?.find((c) => c.id === contractId);
  if (!contract) {
    await ctx.answerCallbackQuery({
      text: i18n.t(locale, 'contracts_not_found_alert'),
      show_alert: true,
    });
    return;
  }

  const { text, keyboard } = await buildContractDetailMessage(contract, locale);

  await ctx
    .editMessageText(text, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    })
    .catch((err) => {
      if (!isMessageToDeleteNotFoundError(err)) throw err;
    });
  await ctx.answerCallbackQuery().catch((err) => {
    if (!isCallbackQueryExpiredError(err)) throw err;
  });
};

/**
 * Handler to go back to contracts list from detail view
 */
export const backToContractsHandler = async (ctx: BotContext) => {
  logger.info(`[CONTRACTS] User ${ctx.from?.id} going back to contracts list`);

  const locale = (await ctx.i18n.getLocale()) || 'uz';
  const page = ctx.session.currentContractsPage || 1;

  let contracts = ctx.session.contracts;
  if (!contracts || contracts.length === 0) {
    const user = await UserService.getUserByTelegramId(ctx.from!.id);
    const identifiers = getSapLookupIdentifiers(user);

    if (identifiers.jshshir || identifiers.cardCode) {
      contracts = await ContractService.getContractsByIdentifiers(identifiers);
      ctx.session.contracts = contracts;
    }
  }

  const paginatedData = ContractService.paginateContracts(contracts || [], page, PAGE_SIZE);
  const { text, keyboard } = buildContractsMessage(paginatedData, locale);

  await ctx
    .editMessageText(text, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    })
    .catch((err) => {
      if (!isMessageToDeleteNotFoundError(err)) throw err;
    });
  await ctx.answerCallbackQuery().catch((err) => {
    if (!isCallbackQueryExpiredError(err)) throw err;
  });
};

/**
 * Handler for back to menu callback
 */
export const backToMenuHandler = async (ctx: BotContext) => {
  const telegramId = ctx.from?.id;
  if (telegramId) {
    const user = await UserService.getUserByTelegramId(telegramId);
    if (user?.is_admin) {
      const locale = (await ctx.i18n.getLocale()) || 'uz';
      const text = i18n.t(locale, 'admin_menu_header');
      const keyboard = getAdminMenuKeyboard(locale);

      if (ctx.callbackQuery) {
        await ctx.deleteMessage().catch((err) => {
          if (!isMessageToDeleteNotFoundError(err)) throw err;
        });
        await ctx.answerCallbackQuery().catch((err) => {
          if (!isCallbackQueryExpiredError(err)) throw err;
        });
      }

      await ctx.reply(text, { reply_markup: keyboard });
      return;
    }
  }

  if (ctx.callbackQuery) {
    await ctx.deleteMessage().catch((err) => {
      if (!isMessageToDeleteNotFoundError(err)) throw err;
    });
    await ctx.answerCallbackQuery().catch((err) => {
      if (!isCallbackQueryExpiredError(err)) throw err;
    });
  }
};

/**
 * Handler for PDF download
 */
export const downloadPdfHandler = async (ctx: BotContext) => {
  const locale = (await ctx.i18n.getLocale()) || 'uz';

  const message = PurchasePdfService.isConfigured()
    ? i18n.t(locale, 'contracts_not_found_alert')
    : i18n.t(locale, 'contracts_coming_soon');

  await ctx.answerCallbackQuery({
    text: message,
    show_alert: true,
  });
};

/**
 * Handler for contract selection from reply keyboard
 */
export const contractSelectionHandler = async (ctx: BotContext) => {
  const text = ctx.message?.text;
  if (!text) return;

  const match = text.match(/^(\d+)\./);
  if (!match) return;

  const index = parseInt(match[1], 10) - 1;
  const locale = (await ctx.i18n.getLocale()) || 'uz';

  let contracts = ctx.session.contracts;
  if (!contracts || contracts.length === 0) {
    const user = await UserService.getUserByTelegramId(ctx.from!.id);
    const identifiers = getSapLookupIdentifiers(user);
    if (identifiers.jshshir || identifiers.cardCode) {
      contracts = await ContractService.getContractsByIdentifiers(identifiers);
      ctx.session.contracts = contracts;
    }
  }

  const contract = contracts?.[index];
  if (!contract) {
    return ctx.reply(i18n.t(locale, 'contracts_not_found_alert'));
  }

  const { text: detailText, keyboard } = await buildContractDetailMessage(contract, locale);
  await ctx.reply(detailText, {
    parse_mode: 'HTML',
    reply_markup: keyboard,
  });
};

/**
 * Handler for back to menu from keyboard
 */
export const backFromContractsToMenuHandler = async (ctx: BotContext) => {
  const locale = (await ctx.i18n.getLocale()) || 'uz';
  const telegramId = ctx.from?.id;

  let isLoggedIn = false;

  if (telegramId) {
    const user = await UserService.getUserByTelegramId(telegramId);
    if (user) {
      isLoggedIn = !user.is_logged_out;
      if (user.is_admin) {
        const text = i18n.t(locale, 'admin_menu_header');
        const keyboard = getAdminMenuKeyboard(locale);
        await ctx.reply(text, { reply_markup: keyboard });
        return;
      }
    }
  }

  const welcomeMsg = i18n.t(locale, 'payments_main_menu');
  await ctx.reply(welcomeMsg, {
    reply_markup: getMainKeyboardByLocale(locale, false, isLoggedIn),
  });
};
