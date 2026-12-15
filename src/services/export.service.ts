import type ExcelJS from 'exceljs';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import db from '../database/database';
import { readBatches } from '../database/read-batches';
import { withTemporaryFile } from '../utils/temporary-file';
import { User } from './user.service';
import { redisService } from '../redis/redis.service';
import { config } from '../config';
import { SupportTicketWithUser } from '../types/support.types';

/**
 * ExportService - Excel generation for admin exports
 */
export class ExportService {
  private static readonly RATE_KEY_PREFIX = 'rate:export:';
  private static readonly RATE_WINDOW = 3600; // 1 hour in seconds

  /**
   * Check rate limit for exports
   */
  static async checkRateLimit(adminId: number): Promise<boolean> {
    const key = `${this.RATE_KEY_PREFIX}${adminId}`;
    const redis = redisService.getClient();

    const current = await redis.incr(key);
    if (current === 1) {
      await redis.expire(key, this.RATE_WINDOW);
    }

    return current <= config.EXPORT_RATE_LIMIT;
  }

  /**
   * Get remaining rate limit time
   */
  static async getRateLimitRemaining(adminId: number): Promise<number> {
    const key = `${this.RATE_KEY_PREFIX}${adminId}`;
    const ttl = await redisService.getClient().ttl(key);
    return ttl > 0 ? ttl : 0;
  }

  static async exportUsersToExcel(send: (path: string) => Promise<unknown>): Promise<void> {
    const { default: Excel } = await import('exceljs');
    await withTemporaryFile(async (path) => {
      const stream = createWriteStream(path, { mode: 0o600 });
      const closed = finished(stream);
      // Observe disk errors even while waiting for the database.
      const workbook = new Excel.stream.xlsx.WorkbookWriter({ stream, useStyles: true });
      workbook.creator = 'Probox Bot';
      try {
        await Promise.all([writeSheets(workbook), closed]);
        await send(path);
      } finally {
        stream.destroy();
        await closed.catch(() => {});
      }
    });
  }
}

function sheet(
  workbook: ExcelJS.stream.xlsx.WorkbookWriter,
  name: string,
  color: string,
  columns: [string, number][],
) {
  const ws = workbook.addWorksheet(name, { properties: { tabColor: { argb: color } } });
  ws.columns = columns.map(([header, width]) => ({ header, width }));
  const header = ws.getRow(1);
  header.font = { bold: true };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4A90D9' } };
  header.alignment = { horizontal: 'center' };
  ws.autoFilter = { from: 'A1', to: 'J1' };
  header.commit();
  return ws;
}

const date = (value?: Date) => (value ? new Date(value).toLocaleString('uz-UZ') : '-');

async function writeSheets(workbook: ExcelJS.stream.xlsx.WorkbookWriter) {
  const users = sheet(workbook, 'Users', 'FF0066', [
    ['ID', 10],
    ['Telegram ID', 15],
    ['First Name', 20],
    ['Last Name', 20],
    ['Phone Number', 18],
    ['SAP Code', 15],
    ['Language', 10],
    ['Is Admin', 10],
    ['Support Banned', 15],
    ['Created At', 20],
  ]);
  await readBatches<User>(
    db('users')
      .where('is_admin', false)
      .orderBy('created_at', 'desc')
      .select(
        'id',
        'telegram_id',
        'first_name',
        'last_name',
        'phone_number',
        'sap_card_code',
        'language_code',
        'is_admin',
        'is_support_banned',
        'created_at',
      ),
    (rows) => {
      for (const u of rows)
        users
          .addRow([
            u.id,
            u.telegram_id,
            u.first_name || '-',
            u.last_name || '-',
            u.phone_number || '-',
            u.sap_card_code || '-',
            u.language_code || 'uz',
            u.is_admin ? 'Yes' : 'No',
            u.is_support_banned ? 'Yes' : 'No',
            date(u.created_at),
          ])
          .commit();
    },
  );
  users.commit();

  const tickets = sheet(workbook, 'Support History', '00FF00', [
    ['ID', 10],
    ['Ticket Number', 15],
    ['Telegram ID', 15],
    ['User Name', 25],
    ['Phone Number', 18],
    ['Message', 40],
    ['Status', 12],
    ['Reply Message', 40],
    ['Created At', 20],
    ['Replied At', 20],
  ]);
  await readBatches<SupportTicketWithUser>(
    db('support_tickets as t')
      .join('users as u', 't.user_telegram_id', 'u.telegram_id')
      .orderBy('t.created_at', 'desc')
      .select(
        't.id',
        't.ticket_number',
        't.user_telegram_id',
        'u.first_name',
        'u.last_name',
        'u.phone_number',
        't.message_text',
        't.status',
        't.reply_message',
        't.created_at',
        't.replied_at',
      ),
    (rows) => {
      for (const t of rows)
        tickets
          .addRow([
            Number(t.id),
            t.ticket_number,
            Number(t.user_telegram_id),
            [t.first_name, t.last_name].filter(Boolean).join(' ') || 'Unknown',
            t.phone_number || '-',
            t.message_text,
            t.status.toUpperCase(),
            t.reply_message || '-',
            date(t.created_at),
            date(t.replied_at),
          ])
          .commit();
    },
  );
  tickets.commit();
  await workbook.commit();
}
