import { rejectRetiredCouponOperation } from './coupon-retirement';
import type { Knex } from 'knex';
import db from '../../database/database';
export type CouponSourceType = 'store_visit' | 'purchase' | 'referral' | 'payment_on_time';
export type CouponStatus = 'active' | 'won' | 'expired';

export interface Coupon {
  id: number;
  code: string;
  promotion_id?: number | null;
  registration_event_id?: number | null;
  source_type: CouponSourceType;
  status: CouponStatus;
  issued_phone_snapshot: string;
  lead_id?: string | null;
  customer_full_name?: string | null;
  sap_doc_entry?: number | null;
  sap_installment_id?: number | null;
  expires_at: Date;
  won_at?: Date | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface RepairablePaymentOnTimeCoupon extends Coupon {
  user_id?: number | null;
}

type DbExecutor = Knex | Knex.Transaction;

export class CouponService {
  static async createCouponsForUser(
    params: {
      userId?: number | null;
      promotionId?: number | null;
      registrationEventId?: number | null;
      sourceType: CouponSourceType;
      phoneSnapshot: string;
      leadId?: string | null;
      customerFullName?: string | null;
      sapDocEntry?: number | null;
      sapInstallmentId?: number | null;
      issuedAt?: Date;
    },
    executor: DbExecutor = db,
  ): Promise<Coupon[]> {
    void params;
    void executor;
    return rejectRetiredCouponOperation();
  }

  static async expireStaleCoupons(): Promise<number> {
    return 0;
  }

  static async markCouponAsWinner(code: string): Promise<Coupon | null> {
    void code;
    return rejectRetiredCouponOperation();
  }

  static async listPaymentOnTimeCouponsForRepair(): Promise<RepairablePaymentOnTimeCoupon[]> {
    return db<RepairablePaymentOnTimeCoupon>('coupons as coupons')
      .leftJoin('coupon_user_mappings as mapping', 'mapping.coupon_id', 'coupons.id')
      .where('coupons.source_type', 'payment_on_time')
      .select('coupons.*', 'mapping.user_id')
      .orderBy('coupons.created_at', 'asc');
  }
}
