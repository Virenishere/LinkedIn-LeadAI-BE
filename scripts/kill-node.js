/**
 * Script to help kill Node.js processes on Windows
 * Run this if you get EPERM errors during Prisma generation
 */

import { exec } from 'child_process';
import { platform } from 'os';

console.log('\n🔍 Checking for running Node.js processes...\n');

if (platform() === 'win32') {
  // Windows
  exec('tasklist /FI "IMAGENAME eq node.exe" /FO CSV', (error, stdout, stderr) => {
    if (error) {
      console.log('No Node.js processes found or error checking processes.');
      return;
    }
    
    const lines = stdout.split('\n').filter(line => line.trim() && !line.includes('node.exe'));
    if (lines.length > 0) {
      console.log('⚠️  Found Node.js processes running:');
      lines.forEach(line => {
        const parts = line.split(',');
        if (parts.length > 1) {
          const pid = parts[1].replace(/"/g, '');
          const name = parts[0].replace(/"/g, '');
          console.log(`   PID: ${pid} - ${name}`);
        }
      });
      console.log('\n💡 To kill these processes, run:');
      console.log('   taskkill /F /IM node.exe');
      console.log('\n   Or manually end them in Task Manager (Ctrl+Shift+Esc)\n');
    } else {
      console.log('✅ No Node.js processes found.\n');
    }
  });
} else {
  // Unix-like
  exec('pgrep -f node || echo "No processes found"', (error, stdout) => {
    if (stdout.includes('No processes found')) {
      console.log('✅ No Node.js processes found.\n');
    } else {
      const pids = stdout.trim().split('\n').filter(Boolean);
      if (pids.length > 0) {
        console.log('⚠️  Found Node.js processes:');
        pids.forEach(pid => console.log(`   PID: ${pid}`));
        console.log('\n💡 To kill these processes, run:');
        console.log(`   kill -9 ${pids.join(' ')}\n`);
      }
    }
  });
}
