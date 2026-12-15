import type { Knex } from 'knex';
import db from './database';

// PostgreSQL holds a stable snapshot while we consume a large ordered query.
// Keep the transaction short: no waiting on Telegram or other external APIs.
export async function readBatches<T>(
  query: Knex.QueryBuilder,
  consume: (rows: T[]) => void | false,
): Promise<void> {
  await db.transaction(async (trx) => {
    await trx.raw('DECLARE bot_rows NO SCROLL CURSOR FOR ?', [query]);
    while (true) {
      const { rows } = await trx.raw('FETCH FORWARD 500 FROM bot_rows');
      if (!rows.length || consume(rows) === false) break;
    }
  });
}
