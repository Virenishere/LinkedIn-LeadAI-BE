/**
 * Alternative build script that skips Prisma generation if client already exists
 * Use this if you're getting EPERM errors and the Prisma client is already generated
 */

import { existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

const prismaClientPath = join(rootDir, 'src', 'generated', 'prisma', 'client.js');

console.log('\n🔍 Checking if Prisma client exists...\n');

if (existsSync(prismaClientPath)) {
  console.log('✅ Prisma client already exists, skipping generation...\n');
  console.log('📦 Compiling TypeScript...\n');
  
  try {
    await execAsync('npx tsc', { cwd: rootDir });
    console.log('✅ TypeScript compilation complete!\n');
    
    console.log('📋 Copying Prisma client to dist...\n');
    await execAsync('node scripts/postbuild.js', { cwd: rootDir });
    console.log('✅ Build complete!\n');
  } catch (error) {
    console.error('❌ Build failed:', error.message);
    process.exit(1);
  }
} else {
  console.log('⚠️  Prisma client not found. Running full build...\n');
  try {
    await execAsync('npm run build', { cwd: rootDir });
  } catch (error) {
    console.error('❌ Build failed:', error.message);
    process.exit(1);
  }
}
