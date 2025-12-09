import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';

/**
 * Cron Job: Update Usage Limits
 * Runs daily at midnight to check and enforce usage limits
 */

export function startUsageLimitsCron() {
  // Run daily at midnight
  cron.schedule('0 0 * * *', async () => {
    console.log('[Cron] Starting usage limits check...');

    try {
      const currentMonth = new Date().toISOString().slice(0, 7);

      // Get all tenants
      const tenants = await prisma.tenant.findMany({
        include: {
          usageLogs: {
            where: {
              month: currentMonth,
            },
          },
        },
      });

      for (const tenant of tenants) {
        // Check connection usage
        const connectionUsage = tenant.usageLogs.find((log) => log.resourceType === 'CONNECTION');
        const connectionCount = connectionUsage?.count || 0;

        // Check message usage
        const messageUsage = tenant.usageLogs.find((log) => log.resourceType === 'MESSAGE');
        const messageCount = messageUsage?.count || 0;

        // Log if approaching limits
        if (connectionCount >= tenant.monthlyConnectionLimit * 0.8) {
          console.log(
            `[Cron] Tenant ${tenant.name} has used ${connectionCount}/${tenant.monthlyConnectionLimit} connections (80%+)`
          );
          // TODO: Send email notification to tenant owner
        }

        if (messageCount >= tenant.monthlyMessageLimit * 0.8) {
          console.log(
            `[Cron] Tenant ${tenant.name} has used ${messageCount}/${tenant.monthlyMessageLimit} messages (80%+)`
          );
          // TODO: Send email notification to tenant owner
        }

        // Check subscription status
        if (tenant.subscriptionStatus === 'PAST_DUE') {
          console.log(`[Cron] Tenant ${tenant.name} subscription is past due`);
          // TODO: Disable tenant automation or send warning
        }
      }

      console.log('[Cron] Usage limits check completed');
    } catch (error) {
      console.error('[Cron] Usage limits check failed:', error);
    }
  });

  console.log('✅ Usage limits cron job started (runs daily at midnight)');
}
