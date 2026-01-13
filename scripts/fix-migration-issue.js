#!/usr/bin/env node

/**
 * Fix Migration Issue Script
 * Resolves shadow database issues when running migrations
 */

const { execSync } = require('child_process');
const path = require('path');

console.log('🔧 Fixing migration issue...\n');

const steps = [
  {
    name: 'Reset Shadow Database',
    command: 'prisma migrate reset --schema=src/db/prisma/schema.prisma --skip-seed --force',
    description: 'Resetting shadow database to resolve conflicts',
    optional: true,
  },
  {
    name: 'Create Migration',
    command: 'prisma migrate dev --schema=src/db/prisma/schema.prisma --name add_automation_lifecycle --create-only',
    description: 'Creating migration file without applying',
  },
  {
    name: 'Apply Migration',
    command: 'prisma migrate deploy --schema=src/db/prisma/schema.prisma',
    description: 'Applying migration directly to database',
  },
];

console.log('⚠️  If you see errors about shadow database, try these options:\n');
console.log('Option 1: Reset shadow database and retry');
console.log('  prisma migrate reset --schema=src/db/prisma/schema.prisma --skip-seed\n');

console.log('Option 2: Mark problematic migration as applied (if table already exists)');
console.log('  prisma migrate resolve --applied 20260106000000_add_accountid_to_cookies --schema=src/db/prisma/schema.prisma\n');

console.log('Option 3: Use migrate deploy instead (bypasses shadow database)');
console.log('  prisma migrate dev --schema=src/db/prisma/schema.prisma --name add_automation_lifecycle --create-only');
console.log('  prisma migrate deploy --schema=src/db/prisma/schema.prisma\n');

console.log('Option 4: Check if LinkedInCookies table exists');
console.log('  If it exists in your database, mark the migration as applied\n');

process.exit(0);
