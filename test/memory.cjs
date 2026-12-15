// Run against the production build, including real OCR and face detection.
require('./offline.cjs');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { subscribe } = require('node:diagnostics_channel');
const { existsSync, statSync, readFileSync } = require('node:fs');
const { Readable } = require('node:stream');
const { setImmediate } = require('node:timers/promises');
const sharp = require('sharp');
const root = join(__dirname, '..', 'dist', 'src');
require(join(root, 'app/bootstrap'));
const { createApiServer } = require(join(root, 'api/server'));
const { OCRService } = require(join(root, 'services/ocr.service'));
const { runImageJob } = require(join(root, 'utils/passport/image-job'));
const { scanPassportImage } = require(join(root, 'conversations/passport_parts/photo.part'));

let workerPeak = 0;
let completed = 0;
subscribe('probox.image', ({ maxRSS }) => {
  workerPeak = Math.max(workerPeak, maxRSS * 1024);
  completed++;
});

// Exercise real file generation, streaming and cleanup. Only the database,
// download source and Telegram transport are replaced with local fixtures.
async function mixedWorkload(image) {
  const { bot } = require(join(root, 'telegram'));
  const { UserService } = require(join(root, 'services/user.service'));
  const { PurchasePdfDeliveryService } = require(
    join(root, 'services/purchase-pdf-delivery.service'),
  );
  const { ExportService } = require(join(root, 'services/export.service'));
  const files = new Set();
  const date = new Date('2026-12-15T00:00:00Z');
  require(join(root, 'database/read-batches')).readBatches = async (query, consume) => {
    const tickets = query.toSQL().sql.includes('support_tickets');
    const count = tickets ? 100001 : 100000;
    for (let start = 0; start < count; start += 500) {
      consume(
        Array.from({ length: Math.min(500, count - start) }, (_, i) => {
          const id = start + i + 1;
          const user = { id, telegram_id: id, first_name: 'Test ' + id, created_at: date };
          return tickets
            ? {
                ...user,
                ticket_number: 'T' + id,
                user_telegram_id: id,
                status: 'open',
                message_text: ('sample ' + id).repeat(20),
              }
            : user;
        }),
      );
      await setImmediate();
    }
  };
  const chunk = Buffer.alloc(65536, 42);
  require('axios').get = async () => ({
    data: Readable.from(
      (function* () {
        for (let i = 0; i < 256; i++) yield chunk;
      })(),
    ),
  });
  UserService.getUserBySapCardCode = async () => ({ telegram_id: 123 });
  UserService.unblockUserIfBlocked = async () => {};
  let deliveries = 0;
  bot.api.sendDocument = async (_id, document) => {
    const stream = await document.toRaw();
    files.add(stream.path);
    let bytes = 0;
    for await (const part of stream) bytes += part.length;
    assert.equal(bytes, 16 * 1024 * 1024);
    deliveries++;
  };
  const results = await Promise.all([
    scanPassportImage(image),
    scanPassportImage(image),
    runImageJob('face', image),
    ExportService.exportUsersToExcel(async (file) => {
      files.add(file);
      assert.ok(statSync(file).size > 0);
    }),
    ...Array.from({ length: 8 }, () =>
      PurchasePdfDeliveryService.process({
        cardCode: 'test',
        pdfUrl: 'https://example.invalid/test.pdf',
      }),
    ),
  ]);
  assert.ok(results[0].isCredible && results[1].isCredible);
  assert.equal(deliveries, 16);
  assert.equal(files.size, 9);
  for (const file of files) assert.equal(existsSync(file), false);
}

async function main() {
  const api = await createApiServer();
  await api.ready();
  const idle = process.memoryUsage.rss();
  const sample = (side, width) =>
    sharp(join(root, 'uploads', side + '.JPG'))
      .resize(width)
      .jpeg()
      .toBuffer();
  try {
    const front = await sample('front', 1280);
    const back = await sample('back', 1280);
    const faceSample = readFileSync(require.resolve('@vladmandic/face-api/demo/sample1.jpg'));
    assert.equal(await runImageJob('face', faceSample), true);
    for (let i = 0; i < 2; i++) {
      // Submit together to exercise queueing, including concurrent callers.
      const [a, face, b] = await Promise.all([
        OCRService.extractPassportData(front),
        runImageJob('face', front),
        OCRService.extractPassportData(back),
      ]);
      assert.ok(a.isCredible && b.isCredible, 'expected the sample fields to be recognized');
      assert.equal(typeof face, 'boolean');
    }
    const large = await sample('back', 3200);
    if (process.argv.includes('--mixed')) {
      for (let round = 1; round <= 3; round++) {
        await mixedWorkload(large);
        console.log('Mixed round ' + round + ' passed');
      }
    } else {
      assert.ok((await scanPassportImage(large)).isCredible, 'full scan of the large image failed');
    }
    assert.ok(completed >= 7);
    // Jobs cannot overlap. Summing the separate high-water marks deliberately
    // overestimates the combined RSS if the two peaks occurred at different times.
    const parentPeak = process.resourceUsage().maxRSS * 1024;
    const upperBound = parentPeak + workerPeak;
    const mib = (bytes) => Math.ceil(bytes / 1048576);
    console.table({
      startupMiB: mib(idle),
      parentPeakMiB: mib(parentPeak),
      largestWorkerMiB: mib(workerPeak),
      combinedUpperBoundMiB: mib(upperBound),
      afterMiB: mib(process.memoryUsage.rss()),
    });
    assert.ok(upperBound < 1_000_000_000, 'Combined process peaks exceeded 1 GB');
  } finally {
    await api.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
