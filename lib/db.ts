// Embedded PostgreSQL (PGlite): real Postgres semantics, no install, data in ./.data.
// The schema file is plain SQL, so it loads into Supabase unchanged later.

import fs from 'node:fs';
import path from 'node:path';
import { PGlite, types } from '@electric-sql/pglite';
import { seed } from '../db/seed';
import { hashPassword } from './password';

export type Queryable = {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
};

const g = globalThis as unknown as { __schoolDb?: Promise<PGlite> };

/** Apply any SQL file in db/migrations that has not run on this database yet. */
async function migrate(db: PGlite): Promise<void> {
  await db.exec('create table if not exists schema_migration (name text primary key)');
  const dir = path.join(process.cwd(), 'db', 'migrations');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort() : [];
  const done = new Set((await db.query<{ name: string }>('select name from schema_migration')).rows.map((r) => r.name));
  for (const file of files) {
    if (done.has(file)) continue;
    await db.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
    await db.query('insert into schema_migration values ($1)', [file]);
  }
}

async function init(): Promise<PGlite> {
  const dir = path.join(process.cwd(), '.data', 'pg');
  fs.mkdirSync(dir, { recursive: true });
  const db = new PGlite(dir, {
    parsers: {
      [types.INT8]: (v: string) => Number(v),
      [types.DATE]: (v: string) => v,
      [types.TIMESTAMP]: (v: string) => v,
    },
  });
  const check = await db.query<{ t: string | null }>("select to_regclass('public.entity')::text as t");
  const fresh = !check.rows[0].t;
  if (fresh) await db.exec(fs.readFileSync(path.join(process.cwd(), 'db', 'schema.sql'), 'utf8'));
  await migrate(db);
  if (fresh) await seed(db);
  // A database from an older version has no accounts: give it the dummy owner so someone can sign in.
  const users = await db.query<{ n: number }>('select count(*) as n from app_user');
  if (users.rows[0].n === 0) {
    await db.query("insert into app_user (username, password_hash, display_name, role) values ('owner', $1, 'Owner', 'owner')", [hashPassword('demo1234')]);
  }
  return db;
}

export function getDb(): Promise<PGlite> {
  return (g.__schoolDb ??= init());
}

export async function q<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const db = await getDb();
  return (await db.query<T>(sql, params)).rows;
}

export async function one<T>(sql: string, params: unknown[] = []): Promise<T> {
  return (await q<T>(sql, params))[0];
}

/** Drop everything and seed again. */
export async function resetDb(): Promise<void> {
  const db = await getDb();
  await db.exec('drop schema public cascade; create schema public;');
  await db.exec(fs.readFileSync(path.join(process.cwd(), 'db', 'schema.sql'), 'utf8'));
  await migrate(db);
  await seed(db);
}
