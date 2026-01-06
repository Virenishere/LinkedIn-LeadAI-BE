// Quick script to apply the database migration
// Run with: node fix-database.js

import { PrismaClient } from './src/generated/prisma/index.js';
import pg from 'pg';

const { Client } = pg;

async function applyMigration() {
  const databaseUrl = process.env.DATABASE_URL;
  
  if (!databaseUrl) {
    console.error('❌ DATABASE_URL not found in environment variables');
    process.exit(1);
  }

  console.log('🔧 Applying database migration...');
  
  const client = new Client({
    connectionString: databaseUrl,
    ssl: {
      rejectUnauthorized: false
    }
  });

  try {
    await client.connect();
    console.log('✅ Connected to database');

    // Check if column already exists
    const checkColumn = await client.query(`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_name = 'LinkedInCookies' 
      AND column_name = 'linkedInAccountId'
    `);

    if (checkColumn.rows.length > 0) {
      console.log('✅ Column linkedInAccountId already exists');
    } else {
      // Add the column
      await client.query(`
        ALTER TABLE "LinkedInCookies" 
        ADD COLUMN "linkedInAccountId" TEXT NOT NULL DEFAULT ''
      `);
      console.log('✅ Added linkedInAccountId column');
    }

    // Check if index exists
    const checkIndex = await client.query(`
      SELECT indexname 
      FROM pg_indexes 
      WHERE tablename = 'LinkedInCookies' 
      AND indexname = 'LinkedInCookies_linkedInAccountId_idx'
    `);

    if (checkIndex.rows.length > 0) {
      console.log('✅ Index already exists');
    } else {
      // Create index
      await client.query(`
        CREATE INDEX "LinkedInCookies_linkedInAccountId_idx" 
        ON "LinkedInCookies"("linkedInAccountId")
      `);
      console.log('✅ Created index');
    }

    console.log('✅ Migration applied successfully!');
    console.log('📝 Next step: Run "npm run prisma:generate" to regenerate Prisma client');

  } catch (error) {
    console.error('❌ Error applying migration:', error.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

applyMigration();
