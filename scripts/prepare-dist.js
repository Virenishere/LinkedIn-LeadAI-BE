/**
 * Prepare dist directory for build
 * Ensures dist folder exists and is clean
 */

import { existsSync, rmSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');
const distDir = join(rootDir, 'dist');

try {
  console.log('\n📁 Preparing dist directory...');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  
  // Remove existing dist directory if it exists
  if (existsSync(distDir)) {
    console.log('   🧹 Cleaning existing dist directory...');
    rmSync(distDir, { recursive: true, force: true });
    console.log('   ✅ Removed old dist directory');
  } else {
    console.log('   ℹ️  No existing dist directory found');
  }
  
  // Create fresh dist directory
  mkdirSync(distDir, { recursive: true });
  console.log('   ✅ Created fresh dist directory');
  
  console.log('\n✅ Dist directory prepared!');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
} catch (error) {
  console.error('\n❌ Error preparing dist directory:', error.message);
  console.error('Stack:', error.stack);
  // Don't exit - let build continue, TypeScript will create it if needed
  console.log('   ℹ️  Continuing anyway (TypeScript will create dist if needed)\n');
}
