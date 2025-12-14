/**
 * Pre-generate script to clean up locked Prisma files on Windows
 * This helps resolve EPERM errors when Prisma tries to rename query engine files
 */

import { existsSync, unlinkSync, readdirSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

const prismaDir = join(rootDir, 'src', 'generated', 'prisma');

// Simple blocking wait function
function wait(ms) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    // Busy wait
  }
}

console.log('\n🧹 Cleaning up Prisma generated files...\n');

if (existsSync(prismaDir)) {
  try {
    const files = readdirSync(prismaDir);
    
    // Find all files that might be locked
    const dllFile = files.find(f => f === 'query_engine-windows.dll.node');
    const tempFiles = files.filter(f => 
      f.includes('.tmp') || 
      f.includes('query_engine-windows.dll.node.tmp')
    );
    
    // Try to delete the main DLL file if it exists (might be locked)
    if (dllFile) {
      const dllPath = join(prismaDir, dllFile);
      
      // Try multiple times with delays (Windows file locking can be slow to release)
      let deleted = false;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          unlinkSync(dllPath);
          console.log(`✅ Deleted locked DLL file: ${dllFile} (attempt ${attempt})`);
          deleted = true;
          break;
        } catch (err) {
          if (attempt < 3) {
            console.log(`   Attempt ${attempt} failed, waiting 500ms before retry...`);
            wait(500); // Blocking wait
          } else {
            if (err.code === 'EPERM' || err.code === 'EBUSY') {
              console.warn(`⚠️  Cannot delete ${dllFile} - file is locked by another process.`);
              console.warn('   Please stop all Node.js processes and try again.');
              console.warn('   Or manually delete: ' + dllPath);
              console.warn('   Or use: npm run build:skip-prisma (if client already exists)');
              console.warn('   Continuing anyway - Prisma may handle this...\n');
            } else {
              console.warn(`⚠️  Could not delete ${dllFile}: ${err.message}`);
            }
          }
        }
      }
    }
    
    // Delete temporary files
    if (tempFiles.length > 0) {
      console.log(`Found ${tempFiles.length} temporary file(s) to clean...`);
      tempFiles.forEach(file => {
        try {
          const filePath = join(prismaDir, file);
          unlinkSync(filePath);
          console.log(`✅ Deleted: ${file}`);
        } catch (err) {
          if (err.code === 'EPERM' || err.code === 'EBUSY') {
            console.warn(`⚠️  Cannot delete ${file} - file is locked.`);
          } else {
            console.warn(`⚠️  Could not delete ${file}: ${err.message}`);
          }
        }
      });
    } else if (!dllFile) {
      console.log('✅ No temporary files found.');
    }
  } catch (err) {
    console.warn('⚠️  Could not clean Prisma directory:', err.message);
    console.warn('   Continuing anyway - Prisma will handle this...');
  }
} else {
  console.log('✅ Prisma directory does not exist yet - will be created.');
}

console.log('\n');
