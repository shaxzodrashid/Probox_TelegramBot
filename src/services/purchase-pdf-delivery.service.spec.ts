import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import axios from 'axios';
import type { InputFile } from 'grammy';

process.env.BOT_ENABLED = 'false';
process.env.API_ENABLED = 'true';
process.env.API_KEY = 'test-api-key';
process.env.API_HOST = '127.0.0.1';
process.env.SUPPORT_GROUP_ID = '-1001234567890';

import { PurchasePdfDeliveryService } from './purchase-pdf-delivery.service';
import { bot } from '../telegram';
import { User, UserService } from './user.service';

const makeUser = (overrides: Partial<User> = {}): User => ({
  id: 21,
  telegram_id: 998001,
  first_name: 'Old',
  last_name: 'Name',
  phone_number: '+998901234567',
  sap_card_code: null,
  jshshir: null,
  passport_series: null,
  address: null,
  language_code: 'uz',
  is_admin: false,
  is_support_banned: false,
  is_logged_out: false,
  is_blocked: false,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

test('PurchasePdfDeliveryService falls back to phone_number, syncs SAP data, then sends the PDF', async () => {
  const serviceInternals = PurchasePdfDeliveryService as unknown as Record<string, unknown>;

  const originalGetUserByJshshir = UserService.getUserByJshshir;
  const originalGetUserBySapCardCode = UserService.getUserBySapCardCode;
  const originalGetUserByPhoneNumber = UserService.getUserByPhoneNumber;
  const originalUpdateUser = UserService.updateUser;
  const originalDownloadPdf = serviceInternals.downloadPdf;
  const originalSendPdfToUser = serviceInternals.sendPdfToUser;
  const originalSendPdfToAdminGroup = serviceInternals.sendPdfToAdminGroup;
  const originalSapService = serviceInternals.sapService;

  const calls: string[] = [];
  const staleUser = makeUser();
  let updatePayload: Partial<User> | undefined;
  let sentUser: User | undefined;

  UserService.getUserByJshshir = async () => {
    calls.push('jshshir');
    return null;
  };
  UserService.getUserBySapCardCode = async () => {
    calls.push('cardCode');
    return null;
  };
  UserService.getUserByPhoneNumber = async (phoneNumber: string) => {
    calls.push(`phone:${phoneNumber}`);
    return staleUser;
  };
  UserService.updateUser = async (id: number, userData: Partial<User>) => {
    calls.push('updateUser');
    assert.equal(id, staleUser.id);
    updatePayload = userData;
    return {
      ...staleUser,
      ...userData,
    };
  };
  serviceInternals.sapService = {
    getBusinessPartnerByPhone: async (phoneNumber: string) => {
      calls.push(`sap:${phoneNumber}`);
      return [
        {
          CardCode: 'BP777',
          CardName: 'Ali Valiyev',
          CardType: 'C',
          Phone1: phoneNumber,
          U_admin: 'yes',
        },
      ];
    },
  };
  serviceInternals.downloadPdf = async () => {};
  serviceInternals.sendPdfToUser = async (user: User) => {
    calls.push('sendUser');
    sentUser = user;
    return { delivered: true };
  };
  serviceInternals.sendPdfToAdminGroup = async () => {
    calls.push('sendAdmin');
    return { delivered: true };
  };

  try {
    const result = await PurchasePdfDeliveryService.process({
      jshshir: '12345678901234',
      cardCode: 'C001',
      phoneNumber: '+998901234567',
      pdfUrl: 'https://example.com/purchase.pdf',
    });

    assert.deepEqual(calls, [
      'jshshir',
      'cardCode',
      'phone:+998901234567',
      'sap:+998901234567',
      'updateUser',
      'sendUser',
      'sendAdmin',
    ]);
    assert.equal(result.matchedBy, 'phone_number');
    assert.equal(result.userFound, true);
    assert.equal(result.userDelivered, true);
    assert.equal(result.adminGroupDelivered, true);
    assert.equal(result.identifiers.phoneNumber, '+998901234567');
    assert.equal(result.user?.sapCardCode, 'BP777');
    assert.equal(result.user?.firstName, 'Ali');
    assert.equal(result.user?.lastName, 'Valiyev');
    assert.equal(result.user?.telegramId, staleUser.telegram_id);

    assert.equal(updatePayload?.sap_card_code, 'BP777');
    assert.equal(updatePayload?.is_admin, true);
    assert.equal(updatePayload?.first_name, 'Ali');
    assert.equal(updatePayload?.last_name, 'Valiyev');
    assert.equal(sentUser?.sap_card_code, 'BP777');
  } finally {
    UserService.getUserByJshshir = originalGetUserByJshshir;
    UserService.getUserBySapCardCode = originalGetUserBySapCardCode;
    UserService.getUserByPhoneNumber = originalGetUserByPhoneNumber;
    UserService.updateUser = originalUpdateUser;
    serviceInternals.downloadPdf = originalDownloadPdf;
    serviceInternals.sendPdfToUser = originalSendPdfToUser;
    serviceInternals.sendPdfToAdminGroup = originalSendPdfToAdminGroup;
    serviceInternals.sapService = originalSapService;
  }
});

test('one streamed download can be reopened for admin delivery and is removed on failure', async (t) => {
  const user = makeUser();
  const download = t.mock.method(axios, 'get', async (_url: string, options: { responseType: string }) => {
    assert.equal(options.responseType, 'stream');
    return { data: Readable.from([Buffer.from('part A'), Buffer.from('part B')]) };
  });
  t.mock.method(UserService, 'getUserBySapCardCode', async () => user);
  t.mock.method(UserService, 'unblockUserIfBlocked', async () => {});
  const deliveries: Array<{ id: string; file: string; text: string }> = [];
  t.mock.method(bot.api, 'sendDocument', async (id: number | string, document: InputFile) => {
    const stream = await document.toRaw() as import('node:fs').ReadStream;
    let text = '';
    for await (const chunk of stream) text += chunk;
    deliveries.push({ id: String(id), file: String(stream.path), text });
    if (String(id) === '-1001234567890') throw new Error('simulated upload failure');
  });

  const result = await PurchasePdfDeliveryService.process({
    cardCode: 'C1', pdfUrl: 'https://example.com/invoice.pdf',
  });
  assert.equal(result.userDelivered, true);
  assert.equal(result.adminGroupDelivered, false);
  assert.equal(download.mock.callCount(), 1);
  assert.deepEqual(deliveries.map((d) => d.id), [String(user.telegram_id), '-1001234567890']);
  assert.deepEqual(deliveries.map((d) => d.text), ['part Apart B', 'part Apart B']);
  assert.equal(deliveries[0].file, deliveries[1].file);
  assert.equal(existsSync(deliveries[0].file), false);
});
