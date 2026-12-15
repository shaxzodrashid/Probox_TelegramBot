import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { Bot } from 'grammy';
import { bot } from './bot';
import {
  adminFaqEditHandler,
  adminPromotionEditHandler,
  adminTemplateEditHandler,
} from './handlers/admin.handler';
import { i18n } from './i18n';
import type { BotContext } from './types/context';
import { redisService } from './redis/redis.service';
import { UserService } from './services/user.service';
import { FaqService } from './services/faq/faq.service';
import { minioService } from './services/minio.service';
import * as telegram from './utils/telegram/telegram-file.util';
import * as scan from './utils/passport/passport-scan.util';
import * as jobs from './utils/passport/image-job';

const redis = redisService.getClient();
redis.disconnect();

function fixture(t: TestContext, locale: string) {
  const data = new Map<string, string | Buffer>();
  const chat = { id: 123, type: 'private', first_name: 'Test' } as const;
  const user = {
    telegram_id: chat.id,
    language_code: locale,
    is_admin: false,
    phone_number: '+998900000001',
  };
  const messages: string[] = [];
  let updateId = 0;
  let replies = 0;
  t.mock.method(redis, 'get', async (key: string) => data.get(key) ?? null);
  t.mock.method(redis, 'getBuffer', async (key: string) => data.get(key) ?? null);
  t.mock.method(redis, 'set', async (key: string, value: string | Buffer, ...args: unknown[]) => {
    if (key === 'conversation:123') {
      assert.ok(Buffer.isBuffer(value));
      assert.deepEqual(args, ['EX', 3 * 86400]);
    }
    data.set(key, value);
    return 'OK';
  });
  t.mock.method(redis, 'expire', async () => 1);
  t.mock.method(redis, 'del', async (key: string) => Number(data.delete(key)));
  t.mock.method(UserService, 'getUserByTelegramId', async () => user);
  t.mock.method(FaqService, 'getLockedDraftForAdmin', async () => null);

  const app = new Bot<BotContext>('123:offline', {
    botInfo: { id: 99, is_bot: true, username: 'offline_bot', first_name: 'Offline' } as never,
    client: {
      fetch: (async (_url: unknown, options?: { body?: unknown }) => {
        if (typeof options?.body === 'string') {
          const { text } = JSON.parse(options.body);
          if (text) messages.push(text);
        }
        const result = { chat, message_id: ++replies, date: 1 };
        return { json: async () => ({ ok: true, result }) };
      }) as never,
    },
  });
  app.use(bot.middleware());
  const send = async (content: string | object) => {
    await app.handleUpdate({
      update_id: ++updateId,
      message: {
        chat,
        message_id: updateId,
        date: 1,
        from: { id: chat.id, is_bot: false, first_name: 'Test' },
        ...(typeof content === 'string' ? { text: content } : content),
      },
    } as never);
  };
  const photo = (id: string) =>
    send({
      photo: [{ file_id: id, file_unique_id: id, width: 720, height: 460 }],
    });
  return { data, messages, send, photo, user, label: (key: string) => i18n.t(locale, key) };
}

for (const locale of ['uz', 'ru']) {
  test('menu permissions and retired keyboards in ' + locale, async (t) => {
    const { user, label, send, messages } = fixture(t, locale);
    await send(label('admin_menu'));
    assert.equal(messages.pop(), label('admin_access_denied'));
    user.is_admin = true;
    await send(label('admin_menu'));
    assert.equal(messages.pop(), label('admin_menu_header'));
    await send(label('admin_campaign_prizes'));
    assert.equal(messages.pop(), label('coupon_program_retired'));
  });
}

test('a phone change accepts only the sender’s shared contact', async (t) => {
  const { data, send, messages, label } = fixture(t, 'uz');
  const update = t.mock.method(UserService, 'updateUserPhone', async () => {});
  const contact = { first_name: 'Test', phone_number: '998901234567', user_id: 123 };
  await send(label('settings_change_phone'));
  await send(contact.phone_number);
  await send({ contact: { ...contact, user_id: 999 } });
  assert.equal(update.mock.callCount(), 0);
  await send({ contact });
  assert.deepEqual(update.mock.calls[0].arguments, [123, '+998901234567']);
  assert.equal(messages.pop(), label('settings_phone_updated'));
  assert.equal(data.has('conversation:123'), false);
});

test('only admins can open promotion, template and FAQ editors with a selected record', async (t) => {
  const { user } = fixture(t, 'ru');
  for (const [handler, name, idKey, field] of [
    [adminPromotionEditHandler, 'Promotion', 'promotionId', 'title_uz'],
    [adminTemplateEditHandler, 'Template', 'templateId', 'content_ru'],
    [adminFaqEditHandler, 'Faq', 'faqId', 'answer_variants'],
  ] as const) {
    const session: Record<string, unknown> = { __language_code: 'ru' };
    const enter = t.mock.fn(async () => {});
    const ctx = {
      session,
      from: { id: 123 },
      callbackQuery: { data: 'edit:21:' + field },
      answerCallbackQuery: async () => {},
      deleteMessage: async () => {},
      reply: async () => {},
      conversation: { exitAll: async () => {}, enter },
    } as unknown as BotContext;
    user.is_admin = false;
    await handler(ctx);
    assert.equal(enter.mock.callCount(), 0);
    user.is_admin = true;
    await handler(ctx);
    assert.deepEqual(session['admin' + name + 'EditTarget'], { [idKey]: 21, field });
    assert.deepEqual(enter.mock.calls[0].arguments, ['admin' + name + 'EditConversation']);
  }
});

test('real grammY passport replay keeps file IDs, saves only on confirmation and clears state', async (t) => {
  const { data, send, photo, label, messages } = fixture(t, 'ru');
  const image = readFileSync('src/uploads/front.JPG');
  const downloads = t.mock.method(telegram, 'downloadTelegramPhoto', async () => image);
  const scans = t.mock.method(scan, 'findBestPassportScan', async () => ({
    cardNumber: 'AA1234567',
    jshshir: null,
    firstName: null,
    lastName: null,
  }));
  const detection = t.mock.method(jobs, 'runImageJob', async () => true);
  const uploads = t.mock.method(minioService, 'uploadUserPassport', async () => {});
  const faces = t.mock.method(minioService, 'uploadFaceId', async () => {});
  const saved = t.mock.method(UserService, 'updateUserPassportData', async () => {});
  const address = t.mock.method(UserService, 'updateUserAddress', async () => {});

  await send(label('settings_add_passport'));
  await send(label('settings_passport_method_photo'));
  await photo('front-id');
  await photo('back-id');
  assert.equal(scans.mock.callCount(), 2);
  assert.equal(messages.pop(), label('settings_passport_enter_jshshir'));
  await send('32165498701234');
  const state = data.get('conversation:123');
  assert.ok(state && state.length < 32768, 'images must stay outside replay storage');
  assert.equal(uploads.mock.callCount(), 0);
  await send(label('settings_passport_confirm_btn'));
  await photo('selfie-id');
  await send('Test address');
  assert.equal(downloads.mock.callCount(), 5);
  assert.equal(scans.mock.callCount(), 2);
  assert.equal(detection.mock.callCount(), 1);
  assert.equal(uploads.mock.callCount(), 1);
  assert.deepEqual(uploads.mock.calls[0].arguments, [123, [image, image]]);
  assert.equal(faces.mock.callCount(), 1);
  assert.deepEqual(saved.mock.calls[0].arguments, [123, '32165498701234', 'AA1234567']);
  assert.deepEqual(address.mock.calls[0].arguments, [123, 'Test address']);
  assert.equal(messages.pop(), label('settings_passport_success'));
  assert.equal(data.has('conversation:123'), false);
  assert.ok(data.has('123'), 'normal session survives conversation cleanup');
});

test('manual passport correction, selfie retry and address do not repeat previous writes', async (t) => {
  const { data, send, photo, label, messages } = fixture(t, 'uz');
  const downloads = t.mock.method(telegram, 'downloadTelegramPhoto', async () =>
    Buffer.from('image'),
  );
  const detection = t.mock.method(jobs, 'runImageJob', async () => true);
  detection.mock.mockImplementationOnce(async () => false);
  const uploads = t.mock.method(minioService, 'uploadUserPassport', async () => {});
  const faces = t.mock.method(minioService, 'uploadFaceId', async () => {});
  const saved = t.mock.method(UserService, 'updateUserPassportData', async () => {});
  t.mock.method(UserService, 'updateUserAddress', async () => {});

  await send(label('settings_add_passport'));
  await send(label('settings_passport_method_manual'));
  await send('X');
  assert.equal(messages.pop(), label('settings_passport_invalid_series'));
  await send('aa 1234567');
  await send('32165498701234');
  await send(label('settings_passport_edit_series'));
  await send('BB7654321');
  await send(label('settings_passport_confirm_btn'));
  await photo('retry');
  await photo('ok');
  await send('Test address');
  assert.equal(messages.pop(), label('settings_passport_success'));
  assert.equal(uploads.mock.callCount(), 0);
  assert.equal(downloads.mock.callCount(), 2);
  assert.equal(faces.mock.callCount(), 1);
  assert.equal(saved.mock.callCount(), 1);
  assert.deepEqual(saved.mock.calls[0].arguments, [123, '32165498701234', 'BB7654321']);
  assert.equal(data.has('conversation:123'), false);
});
