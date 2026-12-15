import cron from 'node-cron';
import { logger } from '../utils/logger';
import { UserService } from '../services/user.service';
import { SapService } from '../sap/sap-hana.service';
import { HanaService } from '../sap/hana.service';
import { normalizeUzPhoneOrNull } from '../utils/uz-phone.util';
import { isSapBusinessPartnerAdmin } from '../utils/sap-business-partner.util';
import type { IBusinessPartner } from '../interfaces/business-partner.interface';

export class SapSyncCron {
  private static readonly logger = logger;
  private static readonly sapService = new SapService(new HanaService());

  static init() {
    const schedule = process.env.SAP_SYNC_CRON_SCHEDULE || '0 0 * * *';

    this.logger.info(`🕐 [CRON] SAP sync job scheduled: ${schedule}`);

    cron.schedule(schedule, async () => {
      try {
        await this.syncUsers();
      } catch (error) {
        this.logger.error('❌ [CRON] SAP sync job failed', error);
      }
    });
  }

  private static async syncUsers() {
    let updated = 0;
    for await (const users of UserService.usersMissingSapCode()) {
      const phones = users.map((user) => normalizeUzPhoneOrNull(user.phone_number));
      const valid = Array.from(new Set(phones.filter((p): p is string => Boolean(p))));
      if (!valid.length) continue;

      const partners = await this.sapService.getBusinessPartnersByPhones(valid);
      // Preserve SAP's first match unless a later record is an administrator.
      const byPhone = new Map<string, IBusinessPartner>();
      for (const partner of partners) {
        for (const raw of [partner.Phone1, partner.Phone2]) {
          const phone = normalizeUzPhoneOrNull(raw);
          if (!phone) continue;
          const first = byPhone.get(phone);
          if (!first || (!isSapBusinessPartnerAdmin(first) && isSapBusinessPartnerAdmin(partner))) {
            byPhone.set(phone, partner);
          }
        }
      }

      for (const [index, user] of users.entries()) {
        const partner = byPhone.get(phones[index] || '');
        if (!partner) continue;
        try {
          await UserService.syncUserWithSap(
            user.telegram_id,
            partner.CardCode,
            isSapBusinessPartnerAdmin(partner),
          );
          updated++;
        } catch (error) {
          this.logger.error(`[SAP-SYNC] Failed to update user ${user.telegram_id}`, error);
        }
      }
    }
    this.logger.info(`[SAP-SYNC] Sync complete: ${updated} users updated.`);
  }
}
