import db from '../database/database';
import { normalizeUzPhoneOrNull } from '../utils/uz-phone.util';

export interface User {
  id: number;
  telegram_id: number;
  first_name?: string | null;
  last_name?: string | null;
  phone_number?: string | null;
  sap_card_code?: string | null;
  jshshir?: string | null;
  passport_series?: string | null;
  address?: string | null;
  language_code: string;
  is_admin: boolean;
  is_support_banned?: boolean;
  is_logged_out?: boolean;
  is_blocked?: boolean;
  created_at: Date;
  updated_at: Date;
}

export const normalizeUserPhoneForIdentity = (
  phoneNumber?: string | null,
): string | null => {
  return normalizeUzPhoneOrNull(phoneNumber);
};

export const isUserIdentitySwitch = (
  currentPhoneNumber?: string | null,
  nextPhoneNumber?: string | null,
): boolean => {
  const normalizedCurrent = normalizeUserPhoneForIdentity(currentPhoneNumber);
  const normalizedNext = normalizeUserPhoneForIdentity(nextPhoneNumber);

  return Boolean(normalizedCurrent && normalizedNext && normalizedCurrent !== normalizedNext);
};

export const getUserIdentityResetData = (): Pick<
  User,
  'jshshir' | 'passport_series' | 'address'
> => ({
  jshshir: null,
  passport_series: null,
  address: null,
});

export class UserService {
  static async getUserById(id: number): Promise<User | null> {
    const user = await db('users').where('id', id).first();
    return user || null;
  }

  static async getUserByPhoneNumber(phoneNumber: string): Promise<User | null> {
    const last9 = phoneNumber.replace(/\D/g, '').slice(-9);
    const normalized = `+998${last9}`;
    const user = await db('users').where('phone_number', normalized).first();
    return user || null;
  }

  static async getUserBySapCardCode(sapCardCode: string): Promise<User | null> {
    const user = await db('users').where('sap_card_code', sapCardCode).first();
    return user || null;
  }

  static async getUserByJshshir(jshshir: string): Promise<User | null> {
    const user = await db('users').where('jshshir', jshshir).first();
    return user || null;
  }

  static async getUserByTelegramId(telegramId: number): Promise<User | null> {
    const user = await db('users').where('telegram_id', telegramId).first();
    return user || null;
  }

  static async createUser(userData: Partial<User>): Promise<User> {
    const [result] = await db('users').insert(userData).returning('id');
    const id = typeof result === 'object' ? result.id : result;
    const user = await db('users').where('id', id).first();
    return user;
  }

  static async updateUser(id: number, userData: Partial<User>): Promise<User> {
    await db('users').where('id', id).update(userData);
    const user = await db('users').where('id', id).first();
    return user;
  }

  static async updateUserLanguage(telegramId: number, languageCode: string): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .update({ language_code: languageCode, updated_at: new Date() });
  }

  static async updateUserName(telegramId: number, firstName: string | null, lastName: string | null): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .update({ first_name: firstName, last_name: lastName, updated_at: new Date() });
  }

  static async updateUserPhone(telegramId: number, phoneNumber: string): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .update({ phone_number: phoneNumber, updated_at: new Date() });
  }

  static async updateUserPassportData(telegramId: number, jshshir: string, passportSeries: string): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .update({ jshshir, passport_series: passportSeries, updated_at: new Date() });
  }

  static async updateUserAddress(telegramId: number, address: string): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .update({ address, updated_at: new Date() });
  }

  /**
   * Mark a user as blocked (user has blocked the bot)
   * This is detected from Telegram API errors when sending messages fails
   */
  static async markUserAsBlocked(telegramId: number): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .update({ is_blocked: true, updated_at: new Date() });
  }

  /**
   * Unblock a user (e.g., when they start the bot again)
   */
  static async unblockUser(telegramId: number): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .update({ is_blocked: false, updated_at: new Date() });
  }
  /**
   * Unblock a user only if they are currently blocked.
   * This limits unnecessary updates and timestamp changes.
   */
  static async unblockUserIfBlocked(telegramId: number): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .andWhere('is_blocked', true)
      .update({ is_blocked: false, updated_at: new Date() });
  }

  static async *usersMissingSapCode() {
    let before: number | undefined;
    while (true) {
      const query = db('users').whereNull('sap_card_code').whereNotNull('phone_number');
      if (before !== undefined) query.where('id', '<', before);
      const users: Pick<User, 'id' | 'telegram_id' | 'phone_number'>[] = await query
        .select('id', 'telegram_id', 'phone_number').orderBy('id', 'desc').limit(500);
      if (!users.length) break;
      yield users;
      before = users[users.length - 1].id;
    }
  }

  static async getUsersWithSapCardCode(): Promise<User[]> {
    return db('users')
      .whereNotNull('sap_card_code')
      .select(
        'id', 'telegram_id', 'sap_card_code', 'first_name', 'last_name', 'phone_number',
        'language_code', 'is_admin', 'created_at', 'updated_at',
      );
  }

  static async getUsersByIds(ids: number[]): Promise<User[]> {
    if (ids.length === 0) {
      return [];
    }

    return db('users')
      .whereIn('id', ids)
      .select('*');
  }

  static async syncUserWithSap(telegramId: number, sapCardCode: string, isAdmin?: boolean): Promise<void> {
    const updateData: Partial<User> & { updated_at: Date } = { 
      sap_card_code: sapCardCode, 
      updated_at: new Date() 
    };

    if (isAdmin !== undefined) {
      updateData.is_admin = isAdmin;
    }

    await db('users')
      .where('telegram_id', telegramId)
      .update(updateData);
  }

  /**
   * Log out user by setting is_logged_out flag
   */
  static async logoutUser(telegramId: number): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .update({ is_logged_out: true, updated_at: new Date() });
  }

  /**
   * Log in user by clearing is_logged_out flag
   */
  static async loginUser(telegramId: number): Promise<void> {
    await db('users')
      .where('telegram_id', telegramId)
      .update({ is_logged_out: false, updated_at: new Date() });
  }

  /**
   * Check if user is logged in (exists and not logged out)
   */
  static async isUserLoggedIn(telegramId: number): Promise<boolean> {
    const user = await db('users')
      .where('telegram_id', telegramId)
      .andWhere('is_logged_out', false)
      .first();
    return !!user;
  }

  /**
   * Get user by telegram ID only if logged in (not logged out)
   */
  static async getLoggedInUser(telegramId: number): Promise<User | null> {
    const user = await db('users')
      .where('telegram_id', telegramId)
      .andWhere('is_logged_out', false)
      .first();
    return user || null;
  }

  static async getAdmins(): Promise<User[]> {
    return db('users').where('is_admin', true).select('*');
  }
}
