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
  console.log('\n📋 Copying generated Prisma files...');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  
  if (existsSync(sourceDir)) {
    // Create dist/generated directory if it doesn't exist
    mkdirSync(destDir, { recursive: true });
    console.log(`   📂 Source: ${sourceDir}`);
    console.log(`   📂 Destination: ${destDir}`);

    // Copy generated files recursively
    cpSync(sourceDir, destDir, { recursive: true });
    console.log('   ✅ Copied generated Prisma files to dist/generated/');
  } else {
    console.log('   ⚠️  No generated files found at src/generated/');
    console.log('   ℹ️  This is okay if Prisma client is generated elsewhere');
  }
  
  console.log('\n✅ Copy complete!');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
} catch (error) {
  console.error('\n❌ Error copying generated files:', error.message);
  console.error('Stack:', error.stack);
  // Don't exit with error - this is optional
  console.log('   ℹ️  Continuing build anyway...\n');
}
