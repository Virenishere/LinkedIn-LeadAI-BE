#!/usr/bin/env node

/**
 * Fix Empty Migration Script
 * Deletes empty migration directory that's causing issues
 */

const fs = require('fs');
const path = require('path');

const migrationDir = path.join(__dirname, '../src/db/prisma/migrations/20260106000000_add_accountid_to_cookies');

console.log('🔧 Fixing empty migration directory...\n');

if (fs.existsSync(migrationDir)) {
  const files = fs.readdirSync(migrationDir);
  
  if (files.length === 0 || !files.includes('migration.sql')) {
    console.log('⚠️  Found empty migration directory: 20260106000000_add_accountid_to_cookies');
    console.log('   This migration has no migration.sql file.\n');
    
    console.log('Options:');
    console.log('1. Delete the empty directory (if changes are already in database)');
    console.log('2. Mark migration as applied (if changes are already in database)');
    console.log('3. Create a placeholder migration.sql file\n');
    
    console.log('Recommended: Delete the empty directory\n');
    console.log('Run this command:');
    console.log(`  rm -rf "${migrationDir}"`);
    console.log('\nOr on Windows:');
    console.log(`  rmdir /s /q "${migrationDir}"`);
    console.log('\nThen retry: npm run prisma:migrate\n');
  } else {
    console.log('✅ Migration directory has migration.sql file');
  }
} else {
  console.log('✅ Migration directory does not exist');
}

process.exit(0);
