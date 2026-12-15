import { rejectRetiredCouponOperation } from './coupon-retirement';
import { IPurchaseInstallment } from '../../interfaces/purchase.interface';
import { SapService } from '../../sap/sap-hana.service';
import { HanaService } from '../../sap/hana.service';
import { User, UserService } from '../user.service';
import {
  Coupon,
  CouponService,
  RepairablePaymentOnTimeCoupon,
} from './coupon.service';

export interface PaymentOnTimeCouponRepairDelivery {
  user_telegram_id: number;
  delivered: boolean;
  dispatch_type: string;
  error?: string;
}

export interface PaymentOnTimeCouponRepairSummary {
  scannedCoupons: number;
  missingInstallmentLinkCoupons: number;
  alreadyMappedCoupons: number;
  ambiguousCoupons: number;
  missingOwnershipCoupons: number;
  repairableCoupons: number;
  wouldRepairCoupons: number;
  repairedCoupons: number;
  skippedCoupons: number;
  notifiedCoupons: number;
  failedNotifications: number;
  sampleSkippedCoupons: Array<{
    couponCode: string;
    reason: string;
  }>;
}

interface InstallmentOwnership {
  installment: IPurchaseInstallment;
  user: User;
}

export class PaymentOnTimeCouponRepairService {
  private static readonly sapService = new SapService(new HanaService());
  private static readonly SAMPLE_LIMIT = 20;

  static buildInstallmentKey(
    docEntry: number | string | null | undefined,
    installmentId: number | string | null | undefined,
  ): string | null {
    if (docEntry === null || docEntry === undefined || installmentId === null || installmentId === undefined) {
      return null;
    }

    return `${docEntry}:${installmentId}`;
  }

  static async sendRecoveryNotificationsForUser(params: {
    user: User;
    coupons: Coupon[];
    installmentsByKey: Map<string, IPurchaseInstallment>;
  }): Promise<PaymentOnTimeCouponRepairDelivery[]> {
    void params;
    return [];
  }

  static async repairHistoricalCoupons(options: {
    dryRun: boolean;
    notify: boolean;
  }): Promise<PaymentOnTimeCouponRepairSummary> {
    if (!options.dryRun || options.notify) {
      return rejectRetiredCouponOperation();
    }
    const summary: PaymentOnTimeCouponRepairSummary = {
      scannedCoupons: 0,
      missingInstallmentLinkCoupons: 0,
      alreadyMappedCoupons: 0,
      ambiguousCoupons: 0,
      missingOwnershipCoupons: 0,
      repairableCoupons: 0,
      wouldRepairCoupons: 0,
      repairedCoupons: 0,
      skippedCoupons: 0,
      notifiedCoupons: 0,
      failedNotifications: 0,
      sampleSkippedCoupons: [],
    };

    const [users, coupons] = await Promise.all([
      UserService.getUsersWithSapCardCode(),
      CouponService.listPaymentOnTimeCouponsForRepair(),
    ]);

    summary.scannedCoupons = coupons.length;

    const usersByCardCode = this.buildUsersByCardCode(users);
    const uniqueCardCodes = Array.from(usersByCardCode.keys());
    const installments = await this.fetchInstallmentsForCardCodes(uniqueCardCodes);
    const { ownershipByKey, ambiguousKeys } = this.buildOwnershipIndex(installments, usersByCardCode);

    for (const coupon of coupons) {
      const installmentKey = this.buildInstallmentKey(
        coupon.sap_doc_entry,
        coupon.sap_installment_id,
      );

      if (!installmentKey) {
        summary.missingInstallmentLinkCoupons += 1;
        this.addSample(summary, coupon, 'missing_installment_link');
        continue;
      }

      if (coupon.user_id) {
        summary.alreadyMappedCoupons += 1;
        continue;
      }

      if (ambiguousKeys.has(installmentKey)) {
        summary.ambiguousCoupons += 1;
        this.addSample(summary, coupon, 'ambiguous_owner');
        continue;
      }

      const ownership = ownershipByKey.get(installmentKey);
      if (!ownership) {
        summary.missingOwnershipCoupons += 1;
        this.addSample(summary, coupon, 'missing_owner');
        continue;
      }

      summary.repairableCoupons += 1;
      summary.wouldRepairCoupons += 1;
    }

    return summary;
  }

  private static buildUsersByCardCode(users: User[]): Map<string, User[]> {
    const usersByCardCode = new Map<string, User[]>();

    for (const user of users) {
      const sapCardCode = user.sap_card_code?.trim();
      if (!sapCardCode) {
        continue;
      }

      const existing = usersByCardCode.get(sapCardCode) || [];
      existing.push(user);
      usersByCardCode.set(sapCardCode, existing);
    }

    return usersByCardCode;
  }

  private static async fetchInstallmentsForCardCodes(
    cardCodes: string[],
  ): Promise<IPurchaseInstallment[]> {
    if (cardCodes.length === 0) {
      return [];
    }

    const installments: IPurchaseInstallment[] = [];
    const chunkSize = 200;

    for (let index = 0; index < cardCodes.length; index += chunkSize) {
      const chunk = cardCodes.slice(index, index + chunkSize);
      const chunkInstallments = await this.sapService.getBatchPurchasesByCardCodes(chunk);
      installments.push(...chunkInstallments);
    }

    return installments;
  }

  private static buildOwnershipIndex(
    installments: IPurchaseInstallment[],
    usersByCardCode: Map<string, User[]>,
  ): {
    ownershipByKey: Map<string, InstallmentOwnership>;
    ambiguousKeys: Set<string>;
  } {
    const ownershipByKey = new Map<string, InstallmentOwnership>();
    const ambiguousKeys = new Set<string>();

    for (const installment of installments) {
      const installmentKey = this.buildInstallmentKey(
        installment.DocEntry,
        installment.InstlmntID,
      );
      if (!installmentKey) {
        continue;
      }

      const candidateUsers = usersByCardCode.get(installment.CardCode) || [];
      if (candidateUsers.length !== 1) {
        ambiguousKeys.add(installmentKey);
        ownershipByKey.delete(installmentKey);
        continue;
      }

      const candidateUser = candidateUsers[0];
      const existing = ownershipByKey.get(installmentKey);

      if (existing && existing.user.id !== candidateUser.id) {
        ambiguousKeys.add(installmentKey);
        ownershipByKey.delete(installmentKey);
        continue;
      }

      if (!ambiguousKeys.has(installmentKey)) {
        ownershipByKey.set(installmentKey, {
          installment,
          user: candidateUser,
        });
      }
    }

    return {
      ownershipByKey,
      ambiguousKeys,
    };
  }

  private static addSample(
    summary: PaymentOnTimeCouponRepairSummary,
    coupon: Pick<RepairablePaymentOnTimeCoupon, 'code'>,
    reason: string,
  ): void {
    if (summary.sampleSkippedCoupons.length >= this.SAMPLE_LIMIT) {
      return;
    }

    summary.sampleSkippedCoupons.push({
      couponCode: coupon.code,
      reason,
    });
  }
}
