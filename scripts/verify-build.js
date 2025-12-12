/**
 * Verify build output
 * Checks that dist folder and required files exist
 */

import { existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');
const distDir = join(rootDir, 'dist');
const indexFile = join(distDir, 'index.js');

try {
  console.log('\n🔍 Verifying build output...');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  
  if (!existsSync(distDir)) {
    console.error('❌ ERROR: dist directory does not exist!');
    console.error(`   Expected path: ${distDir}`);
    console.error('   Build may have failed during TypeScript compilation.');
    console.error('   Check the TypeScript errors above.\n');
    process.exit(1);
  }
  
  console.log(`   ✅ dist directory exists: ${distDir}`);
  
  if (!existsSync(indexFile)) {
    console.error('\n❌ ERROR: dist/index.js does not exist!');
    console.error(`   Expected path: ${indexFile}`);
    console.error('   Build may have failed. Check TypeScript compilation errors above.\n');
    process.exit(1);
  }
  
  console.log(`   ✅ Server entry point exists: ${indexFile}`);
  
  console.log('\n✅ Build verification passed!');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`   📁 dist directory: ${distDir}`);
  console.log(`   🚀 Server entry: ${indexFile}`);
  console.log('   💡 Run "npm start" to start the server');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
} catch (error) {
  console.error('\n❌ ERROR: Error verifying build:', error.message);
  console.error('Stack:', error.stack);
  console.error('\n');
  process.exit(1);
}
