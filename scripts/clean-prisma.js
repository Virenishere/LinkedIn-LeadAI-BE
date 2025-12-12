/**
 * Clean Prisma generated files
 * Run this if you need to reset Prisma client generation
 */

import { existsSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

const generatedDir = join(rootDir, 'src', 'generated');
const nodeModulesPrisma = join(rootDir, 'node_modules', '.prisma');

console.log('🧹 Cleaning Prisma generated files...\n');

// Remove src/generated directory
if (existsSync(generatedDir)) {
  console.log('   Removing src/generated/...');
  rmSync(generatedDir, { recursive: true, force: true });
  console.log('   ✅ Removed src/generated/');
} else {
  console.log('   ℹ️  src/generated/ does not exist');
}

// Remove node_modules/.prisma directory
if (existsSync(nodeModulesPrisma)) {
  console.log('   Removing node_modules/.prisma/...');
  rmSync(nodeModulesPrisma, { recursive: true, force: true });
  console.log('   ✅ Removed node_modules/.prisma/');
} else {
  console.log('   ℹ️  node_modules/.prisma/ does not exist');
}

console.log('\n✅ Cleanup complete!');
