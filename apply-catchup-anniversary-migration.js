#!/usr/bin/env node

/**
 * Script to apply the CatchupAnniversary table migration
 * Run this on your production server or locally with DATABASE_URL set
 */

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import pg from 'pg';

const { Client } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function applyMigration() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    console.error('❌ DATABASE_URL environment variable is not set');
    process.exit(1);
  }

  const migrationPath = join(
    __dirname,
    'src/db/prisma/migrations/20260111112513_add_catchup_anniversary_table/migration.sql'
  );

  let migrationSQL;
  try {
    migrationSQL = readFileSync(migrationPath, 'utf-8');
  } catch (error) {
    console.error(`❌ Failed to read migration file: ${migrationPath}`);
    console.error(error);
    process.exit(1);
  }

  const client = new Client({
    connectionString: databaseUrl,
    ssl: databaseUrl.includes('sslmode=require') ? { rejectUnauthorized: false } : false,
  });

  try {
    console.log('🔌 Connecting to database...');
    await client.connect();
    console.log('✅ Connected to database');

    // Check if table already exists
    const checkResult = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'CatchupAnniversary'
      );
    `);

    if (checkResult.rows[0].exists) {
      console.log('ℹ️  CatchupAnniversary table already exists. Skipping migration.');
      return;
    }

    console.log('📝 Applying migration...');
    await client.query(migrationSQL);
    console.log('✅ Migration applied successfully!');

    // Verify the table was created
    const result = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'CatchupAnniversary'
      );
    `);

    if (result.rows[0].exists) {
      console.log('✅ Verified: CatchupAnniversary table exists');
    } else {
      console.warn('⚠️  Warning: Could not verify table creation');
    }
  } catch (error) {
    console.error('❌ Migration failed:');
    console.error(error.message);
    if (error.code === '42P07') {
      console.log('ℹ️  Table might already exist. This is okay if you\'re re-running the migration.');
    }
    process.exit(1);
  } finally {
    await client.end();
    console.log('🔌 Database connection closed');
  }
}

applyMigration().catch((error) => {
  console.error('❌ Unexpected error:');
  console.error(error);
  process.exit(1);
});
