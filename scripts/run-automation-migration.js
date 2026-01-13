#!/usr/bin/env node

/**
 * Automation Migration Script
 * Runs all necessary steps to set up the automation system
 */

const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

console.log('🚀 Starting Automation Migration...\n');

const steps = [
  {
    name: 'Generate Prisma Client',
    command: 'npm run prisma:generate',
    description: 'Regenerating Prisma client with new automation fields',
  },
  {
    name: 'Create Database Migration',
    command: 'npm run prisma:migrate -- --name add_automation_lifecycle',
    description: 'Creating and applying database migration',
    skipOnError: false,
  },
  {
    name: 'Backfill Prospect Data',
    command: 'npx tsx scripts/migrate-prospect-automation-fields.ts',
    description: 'Migrating existing prospects to automation lifecycle',
    optional: true,
  },
];

let successCount = 0;
let errorCount = 0;

for (const step of steps) {
  console.log(`\n📋 Step: ${step.name}`);
  console.log(`   ${step.description}`);
  
  try {
    execSync(step.command, {
      stdio: 'inherit',
      cwd: __dirname + '/..',
      env: { ...process.env, FORCE_COLOR: '1' },
    });
    console.log(`   ✅ ${step.name} completed`);
    successCount++;
  } catch (error) {
    if (step.optional) {
      console.log(`   ⚠️  ${step.name} failed (optional step, continuing...)`);
      console.log(`   Error: ${error.message}`);
    } else {
      console.log(`   ❌ ${step.name} failed`);
      console.log(`   Error: ${error.message}`);
      errorCount++;
      
      if (!step.skipOnError) {
        console.log('\n❌ Migration failed. Please fix the error above and try again.');
        process.exit(1);
      }
    }
  }
}

console.log('\n' + '='.repeat(50));
if (errorCount === 0) {
  console.log('✅ Migration completed successfully!');
  console.log('\n📝 Next steps:');
  console.log('   1. Restart your server: npm start');
  console.log('   2. Test the API: GET /api/v1/prospects/automation/stats');
  console.log('\n🎉 Automation system is ready to use!');
} else {
  console.log(`⚠️  Migration completed with ${errorCount} error(s)`);
  console.log('   Some steps may need manual intervention.');
}
console.log('='.repeat(50) + '\n');

process.exit(errorCount > 0 ? 1 : 0);
