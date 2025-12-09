import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';

/**
 * Cron Job: Cleanup Old Webhooks
 * Runs daily at 3 AM to clean up old webhook events
 */

export function startWebhookCleanupCron() {
  // Run daily at 3:00 AM
  cron.schedule('0 3 * * *', async () => {
    console.log('[Cron] Starting webhook cleanup...');

    try {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      // Delete processed webhook events older than 30 days
      const result = await prisma.webhookEvent.deleteMany({
        where: {
          processed: true,
          createdAt: {
            lt: thirtyDaysAgo,
          },
        },
      });

      console.log(`[Cron] Deleted ${result.count} old webhook events`);
    } catch (error) {
      console.error('[Cron] Webhook cleanup failed:', error);
    }
  });

  console.log('✅ Webhook cleanup cron job started (runs daily at 3 AM)');
}
