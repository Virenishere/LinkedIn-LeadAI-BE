/**
 * Post-build script to copy Prisma generated files to dist
 */

import { existsSync, cpSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

const sourceDir = join(rootDir, 'src', 'generated');
const destDir = join(rootDir, 'dist', 'generated');

console.log('\n📋 Copying Prisma client to dist...');

if (existsSync(sourceDir)) {
  mkdirSync(destDir, { recursive: true });
  cpSync(sourceDir, destDir, { recursive: true });
  console.log('✅ Prisma client copied to dist/generated/\n');
} else {
  console.log('⚠️  No generated files found. Run "npm run prisma:generate" first.\n');
  process.exit(1);
}
