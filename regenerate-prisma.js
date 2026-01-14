import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

async function regeneratePrisma() {
  try {
    console.log('🔄 Regenerating Prisma client...');
    
    const { stdout, stderr } = await execAsync('npx prisma generate --schema=src/db/prisma/schema.prisma');
    
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
    
    console.log('✅ Prisma client regenerated successfully');
  } catch (error) {
    console.error('❌ Failed to regenerate Prisma client:', error.message);
    throw error;
  }
}

regeneratePrisma()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
