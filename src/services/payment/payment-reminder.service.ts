import { MessageTemplate, MessageTemplateService } from '../message-template.service';
import db from '../../database/database';
import { bot } from '../../telegram';
import { IPurchaseInstallment } from '../../interfaces/purchase.interface';
import { redisService } from '../../redis/redis.service';
import { SapService } from '../../sap/sap-hana.service';
import { HanaService } from '../../sap/hana.service';
import { getAdminMissingTemplateKeyboard } from '../../keyboards/template.keyboards';
import { formatDateForLocale, getTashkentDateKey } from '../../utils/time/tashkent-time.util';
import { logger } from '../../utils/logger';
import { BotNotificationService } from '../bot-notification.service';
import { User, UserService } from '../user.service';
import { formatItemsList } from '../../utils/formatting/items-formatter.util';

const reminderTemplates = {
  d2: 'payment_reminder_d2',
  d1: 'payment_reminder_d1',
  d0: 'payment_reminder_d0',
  overdue: 'payment_overdue',
  paid_late: 'payment_paid_late',
} as const;

type ReminderType = keyof typeof reminderTemplates;
interface Reminder {
  installment: IPurchaseInstallment;
  linked: LinkedUserContext;
  type: ReminderType;
}

interface ProcessingWindow {
  dueDateFrom: string;
  dueDateTo: string;
  processingMonth: string;
  todayIndex: number;
}

interface LinkedUserContext {
  user: User;
  fullName: string;
  locale: string;
}

export interface PaymentReminderRunResult {
  checkedCardCodes: number;
  fetchedInstallments: number;
  remindersSent: number;
  reminderNotificationsSent: number;
  /** Legacy summary fields retained for consumers; rewards are permanently disabled. */
  rewardCouponsIssued: number;
  rewardNotificationsSent: number;
  unlinkedRewardCouponsIssued: number;
  rewardTargetMonth: string;
  dueDateFrom: string;
  dueDateTo: string;
}

export class PaymentReminderRunAlreadyInProgressError extends Error {
  constructor() {
    super('Payment reminder run is already in progress');
    this.name = 'PaymentReminderRunAlreadyInProgressError';
  }
}

export class PaymentReminderService {
  private static readonly sapService = new SapService(new HanaService());
  private static readonly RUN_LOCK_KEY = 'lock:payment-reminder:run';
  private static readonly RUN_LOCK_TTL_SECONDS = 30 * 60;

  private static buildRunLockToken(): string {
    return `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  }

  private static async acquireRunLock(): Promise<string> {
    const token = this.buildRunLockToken();
    const result = await redisService
      .getClient()
      .set(this.RUN_LOCK_KEY, token, 'EX', this.RUN_LOCK_TTL_SECONDS, 'NX');

    if (result !== 'OK') {
      throw new PaymentReminderRunAlreadyInProgressError();
    }

    return token;
  }

  private static async releaseRunLock(token: string): Promise<void> {
    const currentToken = await redisService.get<string>(this.RUN_LOCK_KEY);
    if (currentToken === token) {
      await redisService.delete(this.RUN_LOCK_KEY);
    }
  }

  private static getReminderTypeByDaysLeft(daysLeft: number): ReminderType | null {
    if (daysLeft === 2) return 'd2';
    if (daysLeft === 1) return 'd1';
    if (daysLeft === 0) return 'd0';
    if (daysLeft === -1) return 'overdue';
    return null;
  }

  private static toDayIndex(dateString: string): number {
    const date = new Date(dateString);
    return Math.floor(date.getTime() / 86_400_000);
  }

  private static getMonthBounds(monthKey: string): { start: string; end: string } {
    const match = monthKey.match(/^(\d{4})-(\d{2})$/);
    if (!match) {
      throw new Error(`Processing month must use YYYY-MM format. Received: ${monthKey}`);
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const start = `${match[1]}-${match[2]}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate().toString().padStart(2, '0');

    return {
      start,
      end: `${match[1]}-${match[2]}-${lastDay}`,
    };
  }

  private static addDays(dateKey: string, days: number): string {
    const date = new Date(`${dateKey}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  private static buildProcessingWindow(now: Date): ProcessingWindow {
    const todayKey = getTashkentDateKey(now);
    const todayIndex = this.toDayIndex(todayKey);
    const processingMonth = todayKey.slice(0, 7);
    const monthBounds = this.getMonthBounds(processingMonth);
    const reminderWindowStart = this.addDays(todayKey, -1);
    const reminderWindowEnd = this.addDays(todayKey, 2);

    return {
      dueDateFrom:
        monthBounds.start < reminderWindowStart ? monthBounds.start : reminderWindowStart,
      dueDateTo: monthBounds.end > reminderWindowEnd ? monthBounds.end : reminderWindowEnd,
      processingMonth,
      todayIndex,
    };
  }

  private static isInstallmentFullyPaid(installment: IPurchaseInstallment): boolean {
    const total =
      typeof installment.InstTotal === 'string'
        ? Number(installment.InstTotal)
        : installment.InstTotal;
    const rawPaid = installment.InstPaidToDate ?? installment.InstPaidSys ?? 0;
    const paid = typeof rawPaid === 'string' ? Number(rawPaid) : rawPaid;

    return paid >= total;
  }

  private static getDateKey(value: string | Date | null | undefined): string | null {
    if (!value) {
      return null;
    }

    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) {
        return null;
      }

      return value.toISOString().slice(0, 10);
    }

    const rawDate = value.trim();
    const dateKeyMatch = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
    if (dateKeyMatch) {
      return dateKeyMatch[1];
    }

    const parsedDate = new Date(rawDate);
    if (Number.isNaN(parsedDate.getTime())) {
      return null;
    }

    return parsedDate.toISOString().slice(0, 10);
  }

  private static getInstallmentFullyPaidDateKey(installment: IPurchaseInstallment): string | null {
    return this.getDateKey(installment.InstFullyPaidDate);
  }

  private static isPaidLate(installment: IPurchaseInstallment): boolean {
    const paymentDateKey = this.getInstallmentFullyPaidDateKey(installment);
    const dueDateKey = this.getDateKey(installment.InstDueDate);
    if (!paymentDateKey || !dueDateKey) {
      return false;
    }

    return paymentDateKey > dueDateKey;
  }

  private static buildLinkedUserMap(users: User[]): Map<string, LinkedUserContext> {
    const map = new Map<string, LinkedUserContext>();

    for (const user of users) {
      if (!user.sap_card_code || map.has(user.sap_card_code)) {
        continue;
      }

      map.set(user.sap_card_code, {
        user,
        fullName:
          [user.first_name, user.last_name].filter(Boolean).join(' ') ||
          user.phone_number ||
          'Mijoz',
        locale: user.language_code || 'uz',
      });
    }

    return map;
  }

  private static async fetchInstallments(
    window: ProcessingWindow,
  ): Promise<IPurchaseInstallment[]> {
    return this.sapService.getPaymentReminderInstallments({
      dueDateFrom: window.dueDateFrom,
      dueDateTo: window.dueDateTo,
    });
  }

  private static async logReminder(params: {
    userId: number;
    sapCardCode: string;
    docEntry: number;
    installmentId: number;
    reminderType: ReminderType;
    dueDate: string;
    status: string;
    errorMessage?: string;
  }): Promise<void> {
    await db('payment_reminder_logs').insert({
      user_id: params.userId,
      sap_card_code: params.sapCardCode,
      doc_entry: params.docEntry,
      installment_id: params.installmentId,
      reminder_type: params.reminderType,
      due_date: params.dueDate,
      sent_at: new Date(),
      status: params.status,
      error_message: params.errorMessage || null,
    });
  }

  private static async notifyAdminsAboutMissingTemplates(
    missingTemplates: Set<string>,
  ): Promise<void> {
    if (missingTemplates.size === 0) {
      return;
    }

    const admins = await UserService.getAdmins();
    const templateList = Array.from(missingTemplates).join(', ');

    for (const admin of admins) {
      try {
        await bot.api.sendMessage(
          admin.telegram_id,
          `⚠️ <b>Внимание!</b>\n\nНе найдены активные шаблоны сообщений для CRON-задачи платежных напоминаний:\n<code>${templateList}</code>\n\nПожалуйста, создайте их в админ-панели.`,
          {
            parse_mode: 'HTML',
            reply_markup: getAdminMissingTemplateKeyboard(admin.language_code || 'uz'),
          },
        );
      } catch (error) {
        logger.error(
          `Failed to send missing template warning to admin ${admin.telegram_id}`,
          error,
        );
      }
    }
  }

  private static async loadReminderState(reminders: Reminder[]) {
    const sentRemindersSet = new Set<string>();
    const deliveredMessagesSet = new Set<string>();
    // A full month can exceed PostgreSQL's bind parameter limit. Read only
    // deduplication keys, not years of dispatch payloads and error details.
    for (let i = 0; i < reminders.length; i += 500) {
      const batch = reminders.slice(i, i + 500);
      const keys = batch.map(({ linked, installment }) => [
        linked.user.id,
        installment.DocEntry,
        installment.InstlmntID,
      ]);
      const ids = Array.from(new Set(batch.map(({ linked }) => linked.user.id)));
      const [logs, deliveries] = await Promise.all([
        db('payment_reminder_logs')
          .select('user_id', 'doc_entry', 'installment_id', 'reminder_type')
          .whereIn(['user_id', 'doc_entry', 'installment_id'], keys),
        db('message_dispatch_logs')
          .distinct('user_id', 'dispatch_type')
          .whereIn('user_id', ids)
          .whereIn('dispatch_type', Object.values(reminderTemplates))
          .where('status', 'sent'),
      ]);
      for (const row of logs) {
        sentRemindersSet.add(
          `${row.user_id}:${row.doc_entry}:${row.installment_id}:${row.reminder_type}`,
        );
      }
      for (const row of deliveries) deliveredMessagesSet.add(`${row.user_id}:${row.dispatch_type}`);
    }
    return { sentRemindersSet, deliveredMessagesSet };
  }

  private static async prepareReminders(window: ProcessingWindow) {
    const [users, installments] = await Promise.all([
      UserService.getUsersWithSapCardCode(),
      this.fetchInstallments(window),
    ]);
    const linkedUsers = this.buildLinkedUserMap(users);
    const checked = new Set<string>();
    const reminders: Reminder[] = [];
    for (const installment of installments) {
      checked.add(installment.CardCode);
      const linked = linkedUsers.get(installment.CardCode);
      if (!linked) continue;
      const type = this.isInstallmentFullyPaid(installment)
        ? this.isPaidLate(installment)
          ? 'paid_late'
          : null
        : this.getReminderTypeByDaysLeft(
            this.toDayIndex(installment.InstDueDate) - window.todayIndex,
          );
      if (type) reminders.push({ installment, linked, type });
    }
    return { checkedCardCodes: checked.size, fetchedInstallments: installments.length, reminders };
  }

  static async run(options?: { now?: Date; dryRun?: boolean }): Promise<PaymentReminderRunResult> {
    const runLockToken = await this.acquireRunLock();
    const now = options?.now || new Date();
    const dryRun = options?.dryRun || false;
    const window = this.buildProcessingWindow(now);

    try {
      logger.info(
        `[PAYMENT_REMINDER] Starting run. dryRun=${dryRun} processingMonth=${window.processingMonth} dueDateFrom=${window.dueDateFrom} dueDateTo=${window.dueDateTo}`,
      );

      const [{ checkedCardCodes, fetchedInstallments, reminders }, allTemplates] =
        await Promise.all([this.prepareReminders(window), MessageTemplateService.listTemplates()]);
      const activeTemplatesMap = new Map<string, MessageTemplate>(
        allTemplates
          .filter((t) => t.is_active && t.channel === 'telegram_bot')
          .map((t) => [t.template_type, t]),
      );

      const { sentRemindersSet, deliveredMessagesSet } = await this.loadReminderState(reminders);
      const missingTemplates = new Set<string>();
      let reminderNotificationsSent = 0;
      for (const { installment, linked, type } of reminders) {
        const { user, fullName, locale } = linked;
        const { DocEntry, InstlmntID, InstDueDate } = installment;
        if (sentRemindersSet.has(`${user.id}:${DocEntry}:${InstlmntID}:${type}`)) continue;
        if (dryRun) {
          reminderNotificationsSent++;
          continue;
        }
        const templateType = reminderTemplates[type];
        if (deliveredMessagesSet.has(`${user.id}:${templateType}`)) continue;

        const result = await BotNotificationService.sendTemplateMessage({
          user,
          templateType,
          template: activeTemplatesMap.get(templateType),
          placeholders: {
            customer_name: fullName,
            payment_due_date: formatDateForLocale(InstDueDate, locale),
            product_name: formatItemsList(installment.itemsPairs) || '',
          },
          dispatchType: templateType,
        });
        if (!result.delivered && result.error?.includes('Template not found')) {
          missingTemplates.add(templateType);
        }
        await this.logReminder({
          userId: user.id,
          sapCardCode: installment.CardCode,
          docEntry: DocEntry,
          installmentId: InstlmntID,
          reminderType: type,
          dueDate: InstDueDate,
          status: result.delivered ? 'sent' : 'failed',
          errorMessage: result.error,
        });
        if (result.delivered) reminderNotificationsSent++;
      }
      if (!dryRun) {
        await this.notifyAdminsAboutMissingTemplates(missingTemplates);
      }

      return {
        checkedCardCodes,
        fetchedInstallments,
        remindersSent: reminderNotificationsSent,
        reminderNotificationsSent,
        rewardCouponsIssued: 0,
        rewardNotificationsSent: 0,
        unlinkedRewardCouponsIssued: 0,
        rewardTargetMonth: window.processingMonth,
        dueDateFrom: window.dueDateFrom,
        dueDateTo: window.dueDateTo,
      };
    } finally {
      await this.releaseRunLock(runLockToken);
    }
  }
}
