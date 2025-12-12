/**
 * Clean Prisma generated files to resolve Windows file locking issues
 * Run this before building if you encounter EPERM errors
 */

import { existsSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

const generatedDir = join(rootDir, 'src', 'generated');
const nodeModulesPrisma = join(rootDir, 'node_modules', '.prisma');

try {
  console.log('🧹 Cleaning Prisma generated files...');
  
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
  
  console.log('✅ Cleanup complete! You can now run: npm run prisma:generate');
} catch (error) {
  console.error('❌ Error during cleanup:', error.message);
  console.log('\n💡 Try these steps manually:');
  console.log('   1. Close all running Node.js processes');
  console.log('   2. Close any IDEs or editors that might have files open');
  console.log('   3. Delete src/generated/ folder manually');
  console.log('   4. Delete node_modules/.prisma/ folder manually');
  console.log('   5. Run: npm run prisma:generate');
  process.exit(1);
}
