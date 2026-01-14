import pg from 'pg';
import fs from 'fs';
import dotenv from 'dotenv';

dotenv.config();

const { Client } = pg;

async function applyMigration() {
  // Modify the connection string to disable SSL verification
  const connectionString = process.env.DATABASE_URL.replace('sslmode=require', 'sslmode=no-verify');
  
  const client = new Client({
    connectionString: connectionString,
  });

  try {
    await client.connect();
    console.log('🔗 Connected to database');

    // Read the migration SQL file
    const migrationSql = fs.readFileSync(
      './src/db/prisma/migrations/20260114000000_add_message_automation_fields/migration.sql',
      'utf8'
    );

    console.log('📋 Applying migration: add_message_automation_fields');
    
    // Execute the migration
    await client.query(migrationSql);

    console.log('✅ Migration applied successfully');

    // Update the _prisma_migrations table to track this migration
    const migrationName = '20260114000000_add_message_automation_fields';
    const checksum = Buffer.from(migrationSql).toString('base64').substring(0, 64);
    
    await client.query(`
      INSERT INTO "_prisma_migrations" 
      ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
      VALUES (
        gen_random_uuid(),
        $1,
        NOW(),
        $2,
        NULL,
        NULL,
        NOW(),
        1
      )
      ON CONFLICT DO NOTHING
    `, [checksum, migrationName]);

    console.log('📝 Migration recorded in _prisma_migrations table');

  } catch (error) {
    console.error('❌ Migration failed:', error.message);
    throw error;
  } finally {
    await client.end();
    console.log('🔌 Database connection closed');
  }
}

applyMigration()
  .then(() => {
    console.log('🎉 All done!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('💥 Fatal error:', error);
    process.exit(1);
  });
