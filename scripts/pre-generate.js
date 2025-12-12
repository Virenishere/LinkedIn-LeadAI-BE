/**
 * Pre-generate script (Cross-platform)
 * Ensures Prisma can generate files by cleaning locked files
 */

import { existsSync, rmSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import { platform } from 'os';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

const generatedDir = join(rootDir, 'src', 'generated', 'prisma');
const isWindows = platform() === 'win32';

function killNodeProcesses() {
  try {
    console.log('🔄 Checking for running Node.js processes...');
    if (isWindows) {
      // Windows: Use taskkill (suppress output to reduce noise)
      try {
        const result = execSync('taskkill /F /IM node.exe 2>nul', { encoding: 'utf-8' });
        // Only show message if processes were actually killed
        if (result && result.includes('SUCCESS')) {
          const count = (result.match(/SUCCESS/g) || []).length;
          console.log(`   ✅ Stopped ${count} Node.js process${count !== 1 ? 'es' : ''}`);
        } else {
          console.log('   ℹ️  No Node.js processes found or already stopped');
        }
      } catch (e) {
        // Exit code 128 means no processes found - this is fine
        if (e.status === 128 || e.code === 128) {
          console.log('   ℹ️  No Node.js processes found or already stopped');
        } else {
          console.log('   ℹ️  Could not check for Node.js processes (non-critical)');
        }
      }
    } else {
      // Linux/Unix: Use pkill (if available)
      try {
        execSync('pkill -f node 2>/dev/null || true', { stdio: 'ignore' });
        console.log('   ℹ️  Attempted to stop Node.js processes (if any)');
      } catch (e) {
        // Ignore - pkill might not be available or no processes running
        console.log('   ℹ️  No Node.js processes found or already stopped');
      }
    }
  } catch (error) {
    // Ignore errors - process might not exist
    console.log('   ℹ️  Could not check for Node.js processes (non-critical)');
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
    
    // Platform-specific query engine files
    const queryEngineFiles = isWindows
      ? [join(generatedDir, 'query_engine-windows.dll.node')]
      : [
          join(generatedDir, 'query_engine-linux-musl-openssl-3.0.x'),
          join(generatedDir, 'query_engine-linux-musl-openssl-3.0.x.node'),
          join(generatedDir, 'libquery_engine-linux-musl-openssl-3.0.x.so.node'),
        ];
    
    // Wait for files to be unlocked (only on Windows where file locking is an issue)
    if (isWindows) {
      for (const queryEnginePath of queryEngineFiles) {
        if (existsSync(queryEnginePath)) {
          console.log('   ⏳ Waiting for query engine file to unlock...');
          if (!waitForFileUnlock(queryEnginePath)) {
            console.log('   ⚠️  File still locked, attempting force delete...');
          }
        }
      }
    }
    
    // Remove the entire generated directory
    if (existsSync(generatedDir)) {
      try {
        rmSync(generatedDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 });
        console.log('   ✅ Cleaned generated/prisma directory');
      } catch (error) {
        console.log('   ⚠️  Could not fully clean directory:', error.message);
        // On Linux, this is usually fine - Prisma will overwrite
        if (!isWindows) {
          console.log('   ℹ️  Continuing anyway (Linux - Prisma will handle overwrite)');
        } else {
          console.log('   💡 Try closing all Node.js processes and IDEs, then run again');
          // Try to remove just the problematic files
          for (const queryEnginePath of queryEngineFiles) {
            try {
              if (existsSync(queryEnginePath)) {
                rmSync(queryEnginePath, { force: true, maxRetries: 3, retryDelay: 1000 });
                console.log('   ✅ Removed locked query engine file');
              }
            } catch (e) {
              // On Windows, this might be a problem, but on Linux it's usually fine
              if (isWindows) {
                console.log('   ⚠️  Could not remove locked file (non-critical on clean builds)');
              }
            }
          }
        }
      }
    } else {
      console.log('   ℹ️  Generated directory does not exist (clean build)');
    }
    
    console.log('✅ Pre-generate cleanup complete!');
  } catch (error) {
    console.error('❌ Error during cleanup:', error.message);
    // Don't exit on error - let Prisma try to generate anyway
    // On Linux, this is usually fine
    if (isWindows) {
      console.log('\n💡 Manual steps (if build fails):');
      console.log('   1. Close all Node.js processes');
      console.log('   2. Close VS Code');
      console.log('   3. Delete: backend\\src\\generated\\prisma\\');
      console.log('   4. Run: npm run prisma:generate');
    } else {
      console.log('   ℹ️  Continuing anyway (Linux - Prisma will handle this)');
    }
    // Always exit with success code so build continues
  }
}

// Main execution - wrapped to always exit successfully
try {
  console.log(`\n🚀 Pre-generate script (${isWindows ? 'Windows' : 'Linux/Unix'})`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  killNodeProcesses();
  cleanGeneratedFiles();
  console.log('\n✅ Pre-generate complete! Ready to generate Prisma client.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  process.exit(0); // Explicitly exit with success
} catch (error) {
  console.error('\n⚠️  Pre-generate script encountered an error:', error.message);
  console.error('Stack:', error.stack);
  console.log('ℹ️  Continuing with Prisma generate anyway...\n');
  process.exit(0); // Always exit with success so build continues
}
