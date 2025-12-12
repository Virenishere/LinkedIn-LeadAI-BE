/**
 * Pre-generate script for Windows
 * Ensures Prisma can generate files by cleaning locked files
 */

import { existsSync, rmSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

const generatedDir = join(rootDir, 'src', 'generated', 'prisma');

function killNodeProcesses() {
  try {
    console.log('🔄 Checking for running Node.js processes...');
    // Try to find and kill Node processes on Windows
    try {
      execSync('taskkill /F /IM node.exe 2>nul', { stdio: 'ignore' });
      console.log('   ✅ Stopped Node.js processes');
    } catch (e) {
      console.log('   ℹ️  No Node.js processes found or already stopped');
    }
  } catch (error) {
    // Ignore errors - process might not exist
  }
}

function waitForFileUnlock(filePath, maxAttempts = 10, delay = 500) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      // Try to access the file
      if (existsSync(filePath)) {
        const stats = statSync(filePath);
        // If we can read stats, file might be accessible
        return true;
      }
      return true; // File doesn't exist, so it's "unlocked"
    } catch (error) {
      if (i < maxAttempts - 1) {
        console.log(`   ⏳ Waiting for file to unlock (attempt ${i + 1}/${maxAttempts})...`);
        // Sleep/delay
        const start = Date.now();
        while (Date.now() - start < delay) {
          // Busy wait
        }
      } else {
        return false;
      }
    }
  }
  return false;
}

function cleanGeneratedFiles() {
  try {
    console.log('🧹 Cleaning Prisma generated files...');
    
    const queryEnginePath = join(generatedDir, 'query_engine-windows.dll.node');
    
    // Wait for file to be unlocked
    if (existsSync(queryEnginePath)) {
      console.log('   ⏳ Waiting for query engine file to unlock...');
      if (!waitForFileUnlock(queryEnginePath)) {
        console.log('   ⚠️  File still locked, attempting force delete...');
      }
    }
    
    // Remove the entire generated directory
    if (existsSync(generatedDir)) {
      try {
        rmSync(generatedDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 });
        console.log('   ✅ Cleaned generated/prisma directory');
      } catch (error) {
        console.log('   ⚠️  Could not fully clean directory:', error.message);
        console.log('   💡 Try closing all Node.js processes and IDEs, then run again');
        // Try to remove just the problematic file
        try {
          if (existsSync(queryEnginePath)) {
            rmSync(queryEnginePath, { force: true, maxRetries: 3, retryDelay: 1000 });
            console.log('   ✅ Removed locked query engine file');
          }
        } catch (e) {
          console.log('   ❌ Could not remove locked file. Please:');
          console.log('      1. Close all Node.js processes');
          console.log('      2. Close VS Code or other editors');
          console.log('      3. Manually delete: src/generated/prisma/query_engine-windows.dll.node');
          process.exit(1);
        }
      }
    } else {
      console.log('   ℹ️  Generated directory does not exist');
    }
    
    console.log('✅ Pre-generate cleanup complete!');
  } catch (error) {
    console.error('❌ Error during cleanup:', error.message);
    console.log('\n💡 Manual steps:');
    console.log('   1. Close all Node.js processes (taskkill /F /IM node.exe)');
    console.log('   2. Close VS Code');
    console.log('   3. Delete: backend\\src\\generated\\prisma\\');
    console.log('   4. Run: npm run prisma:generate');
    process.exit(1);
  }
}

// Main execution
console.log('🚀 Pre-generate script for Windows\n');
killNodeProcesses();
cleanGeneratedFiles();
console.log('\n✅ Ready to generate Prisma client!');
