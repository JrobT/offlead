import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import parksSql from './fixtures/parks-london.sql?raw';

// Runs before each test file: the real migrations, on the real (local) D1 ...
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// ... and the parks table, loaded from the pipeline exporter's output for a
// slice of London (pipeline/parks-export.ts), as it would be in production.
// D1's exec takes one statement per line.
const statements = parksSql.split('\n').filter((line) => line.startsWith('INSERT'));
await env.DB.exec(statements.join('\n'));
