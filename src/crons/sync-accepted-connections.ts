import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { connectionService } from '../modules/connections/connection.service.js';

/**
 * Step 5: Sync Accepted Connections - "The Update Checker"
 * 
 * What It Does (In Plain English):
 * LinkedIn doesn't tell you instantly when someone accepts your connection request.
 * This cron job checks Unipile periodically to find newly accepted connections
 * and updates their status in the database.
 * 
 * How It Works:
 * 1. Get Connection List - Calls Unipile API: GET /api/v1/users/chats
 * 2. Filter for Connections - Only keeps records where Type = "USER" and has attendee_id
 * 3. Loop Through Each Connection - Match against database records
 * 4. Update Found Records - Set status to "ACCEPTED_REQUEST" and save IDs
 * 5. Trigger Enrichment - Those with "Accepted request" will be picked up by enrichment flow
 * 
 * When It Runs:
 * - Every 2 hours during business hours (9 AM - 6 PM)
 * - Every 4 hours outside business hours
 * - Can also be triggered manually via API
 * - Triggered automatically after connection requests are sent
 * 
 * Key Updates Made:
 * - Status → "ACCEPTED_REQUEST"
 * - attendeeId → LinkedIn user ID
 * - attendeeProviderId → Alternative ID
 * - chatId → For sending messages later
 */

export function startConnectionSyncCron() {
  // Run every 2 hours during business hours (9 AM - 6 PM)
  // This ensures timely updates during active hours
  cron.schedule('0 9,11,13,15,17 * * *', async () => {
    console.log('[Step 5 Cron] 📅 Business hours sync - Starting connection sync...');
    await runConnectionSync();
  });

  // Run every 4 hours outside business hours (6 PM - 9 AM)
  cron.schedule('0 21,1,5 * * *', async () => {
    console.log('[Step 5 Cron] 🌙 Off-hours sync - Starting connection sync...');
    await runConnectionSync();
  });

  console.log('✅ Step 5: Connection sync cron job started');
  console.log('   Schedule: Every 2 hours (9 AM - 5 PM), Every 4 hours (off-hours)');
}

/**
 * Main sync function - can be called by cron or manually
 */
async function runConnectionSync(): Promise<{
  success: boolean;
  accountsProcessed: number;
  totalUpdated: number;
  errors: string[];
}> {
  const results = {
    success: true,
    accountsProcessed: 0,
    totalUpdated: 0,
    errors: [] as string[],
  };

  try {
    // Get all active LinkedIn accounts
    const linkedInAccounts = await prisma.linkedInAccount.findMany({
      where: {
        isActive: true,
        status: 'OK',
      },
      include: {
        tenant: true,
      },
    });

    console.log(`[Step 5 Cron] Found ${linkedInAccounts.length} active LinkedIn accounts`);

    for (const account of linkedInAccounts) {
      results.accountsProcessed++;
      
      try {
        const result = await connectionService.syncAcceptedConnections(
          account.tenantId,
          account.id
        );

        results.totalUpdated += result.updatedProspects || 0;

        console.log(
          `[Step 5 Cron] ✅ Synced ${result.updatedProspects || 0} connections for ${account.profileName || account.id}`
        );

        // Add random delay between accounts to avoid rate limits
        await delay(3000 + Math.random() * 3000);
      } catch (error: any) {
        console.error(`[Step 5 Cron] ❌ Failed to sync connections for account ${account.id}:`, error.message);
        results.errors.push(`${account.profileName || account.id}: ${error.message}`);
      }
    }

    console.log(`[Step 5 Cron] 📊 Sync completed:`, {
      accountsProcessed: results.accountsProcessed,
      totalUpdated: results.totalUpdated,
      errors: results.errors.length,
    });

    return results;
  } catch (error: any) {
    console.error('[Step 5 Cron] ❌ Connection sync failed:', error.message);
    results.success = false;
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  }
}

/**
 * Manual trigger function for API endpoint
 */
export async function triggerConnectionSync(): Promise<{
  success: boolean;
  message: string;
  results?: {
    accountsProcessed: number;
    totalUpdated: number;
    errors: string[];
  };
}> {
  try {
    console.log('[Step 5] 🚀 Manual connection sync triggered');
    const results = await runConnectionSync();
    
    return {
      success: results.success,
      message: `Sync complete: ${results.totalUpdated} connections updated across ${results.accountsProcessed} accounts`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Sync failed: ${error.message}`,
    };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
