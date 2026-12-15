import type { Knex } from 'knex';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

// The container runs JS from dist. Keep the original .ts names in the Knex
// ledger so an upgrade never tries to replay existing production migrations.
const directory = path.join(__dirname, 'src/database/migrations');
const compiled: Knex.MigrationSource<{ file: string; url: string }> = {
  async getMigrations() {
    return (await readdir(directory))
      .filter((name) => name.endsWith('.js'))
      .sort()
      .map((name) => ({
        file: name.replace(/\.js$/, '.ts'),
        url: pathToFileURL(path.join(directory, name)).href,
      }));
  },
  getMigrationName: ({ file }) => file,
  getMigration: async ({ url }) => (await import(url)).default,
};

const common: Knex.Config = {
  client: 'pg',
  connection: {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
  },
  migrations: __filename.endsWith('.js')
    ? { migrationSource: compiled }
    : { directory, extension: 'ts' },
};

const config: Record<string, Knex.Config> = {
  development: { ...common, seeds: { directory: './src/database/seeds' } },
  production: { ...common, pool: { min: 2, max: 10 } },
};

export default config;
