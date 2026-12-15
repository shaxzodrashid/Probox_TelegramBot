import type { Coupon } from './coupon.service';
import { COUPON_PROGRAM_RETIRED } from './coupon-retirement';

export class CouponRegistrationService {
  static async process() {
    return { processed: false, reason: COUPON_PROGRAM_RETIRED, coupons: [], delivery: [] };
  }

  static async claimPendingCouponsForUser(): Promise<{
    coupons: Coupon[];
    delivery: never[];
  }> {
    return { coupons: [], delivery: [] };
  }
}
