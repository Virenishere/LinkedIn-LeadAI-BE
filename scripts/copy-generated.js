/**
 * Cross-platform script to copy generated Prisma files
 * Works on Windows, Linux, and macOS
 */

import { existsSync, mkdirSync, cpSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

const sourceDir = join(rootDir, 'src', 'generated');
const destDir = join(rootDir, 'dist', 'generated');

try {
  if (existsSync(sourceDir)) {
    // Create dist/generated directory if it doesn't exist
    mkdirSync(destDir, { recursive: true });

    // Copy generated files recursively
    cpSync(sourceDir, destDir, { recursive: true });
    console.log('✅ Copied generated Prisma files to dist/generated/');
  } else {
    console.log('⚠️  No generated files found at src/generated/');
    console.log('   This is okay if Prisma client is generated elsewhere');
  }
} catch (error) {
  console.error('❌ Error copying generated files:', error.message);
  // Don't exit with error - this is optional
  console.log('   Continuing build anyway...');
}
