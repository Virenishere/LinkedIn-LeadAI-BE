import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { connectionService } from '../modules/connections/connection.service.js';

/**
 * Cron Job: Sync Accepted Connections
 * Runs every 6 hours to sync accepted LinkedIn connections
 */

export function startConnectionSyncCron() {
  // Run every 6 hours
  cron.schedule('0 */6 * * *', async () => {
    console.log('[Cron] Starting connection sync...');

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

      let totalUpdated = 0;

      for (const account of linkedInAccounts) {
        try {
          const result = await connectionService.syncAcceptedConnections(
            account.tenantId,
            account.id
          );

          totalUpdated += result.updatedProspects;

          console.log(
            `[Cron] Synced ${result.updatedProspects} connections for tenant ${account.tenantId}`
          );

          // Add random delay to avoid rate limits
          await delay(5000 + Math.random() * 5000);
        } catch (error: any) {
          console.error(`[Cron] Failed to sync connections for account ${account.id}:`, error);
        }
      }

      console.log(`[Cron] Connection sync completed. Total updated: ${totalUpdated}`);
    } catch (error) {
      console.error('[Cron] Connection sync failed:', error);
    }
  });

  console.log('✅ Connection sync cron job started (runs every 6 hours)');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
