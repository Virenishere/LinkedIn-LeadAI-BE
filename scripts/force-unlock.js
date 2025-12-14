/**
 * Force unlock script - Shows what's locking the Prisma DLL file
 * and provides commands to stop the processes
 */

import { exec } from 'child_process';
import { promisify } from 'util';
import { platform } from 'os';

const execAsync = promisify(exec);

console.log('\n🔍 Finding processes locking the Prisma DLL file...\n');

if (platform() === 'win32') {
  // Windows - use handle.exe or PowerShell to find what's locking the file
  const dllPath = process.cwd() + '\\src\\generated\\prisma\\query_engine-windows.dll.node';
  
  console.log('Checking for Node.js processes...\n');
  
  try {
    // Find all node.exe processes
    const { stdout } = await execAsync('tasklist /FI "IMAGENAME eq node.exe" /FO CSV /NH');
    
    if (stdout.trim() && !stdout.includes('INFO: No tasks')) {
      const lines = stdout.split('\n').filter(line => line.trim());
      console.log(`⚠️  Found ${lines.length} Node.js process(es) running:\n`);
      
      lines.forEach((line, index) => {
        const parts = line.split(',');
        if (parts.length > 1) {
          const pid = parts[1].replace(/"/g, '').trim();
          const name = parts[0].replace(/"/g, '').trim();
          console.log(`   ${index + 1}. PID: ${pid} - ${name}`);
        }
      });
      
      console.log('\n💡 To stop all Node.js processes, run:');
      console.log('   taskkill /F /IM node.exe\n');
      console.log('   Or use: npm run stop-node\n');
    } else {
      console.log('✅ No Node.js processes found.\n');
      console.log('💡 The file might be locked by:');
      console.log('   - An IDE/Editor (VS Code, WebStorm, etc.)');
      console.log('   - Windows Defender or antivirus');
      console.log('   - Another application\n');
      console.log('💡 Try:');
      console.log('   1. Close your IDE/Editor');
      console.log('   2. Restart your computer');
      console.log('   3. Or manually delete the file in File Explorer\n');
    }
  } catch (error) {
    console.log('⚠️  Could not check processes:', error.message);
    console.log('\n💡 Try manually:');
    console.log('   1. Open Task Manager (Ctrl+Shift+Esc)');
    console.log('   2. End all "node.exe" processes');
    console.log('   3. Close your IDE/Editor');
    console.log('   4. Try build again\n');
  }
} else {
  console.log('💡 On Unix/Linux, run:');
  console.log('   lsof | grep query_engine-windows.dll.node');
  console.log('   or');
  console.log('   fuser query_engine-windows.dll.node\n');
}
