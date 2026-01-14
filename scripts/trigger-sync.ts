/**
 * Manually trigger the connection sync to update accepted connections
 */
import { triggerConnectionSync } from '../src/crons/sync-accepted-connections.js';

async function main() {
  console.log('\n🚀 Triggering manual connection sync...\n');
  
  const result = await triggerConnectionSync();
  
  console.log('\n📊 Sync Result:');
  console.log(JSON.stringify(result, null, 2));
}

main().catch(console.error);

