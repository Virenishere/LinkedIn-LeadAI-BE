/**
 * Script to forcefully stop all Node.js processes on Windows
 * Run this if you get EPERM errors during Prisma generation
 */

import { exec } from 'child_process';
import { platform } from 'os';

console.log('\n🛑 Stopping all Node.js processes...\n');

if (platform() === 'win32') {
  // Windows - use taskkill
  exec('taskkill /F /IM node.exe /T', (error, stdout, stderr) => {
    if (error) {
      if (error.code === 128) {
        console.log('✅ No Node.js processes were running.\n');
      } else {
        console.log('⚠️  Error stopping processes:', error.message);
        console.log('   You may need to run this as Administrator.\n');
      }
      return;
    }
    
    console.log('✅ Successfully stopped all Node.js processes.');
    console.log(stdout);
    console.log('\n💡 You can now run: npm run build\n');
  });
} else {
  // Unix-like
  exec('pkill -9 node || echo "No processes found"', (error, stdout) => {
    if (stdout.includes('No processes found')) {
      console.log('✅ No Node.js processes were running.\n');
    } else {
      console.log('✅ Successfully stopped Node.js processes.\n');
      console.log('💡 You can now run: npm run build\n');
    }
  });
}
