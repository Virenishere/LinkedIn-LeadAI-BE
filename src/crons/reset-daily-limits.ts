import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';

/**
 * Cron Job: Reset Daily Account Usage Limits
 * Runs daily at midnight to reset connection, InMail, and message counts
 * This ensures daily limits are properly enforced per LinkedIn account
 */
export function startResetDailyLimitsCron() {
  // Run daily at midnight (00:00:00)
  cron.schedule('0 0 * * *', async () => {
    console.log('[Cron] Starting daily limits reset...');
    const startTime = Date.now();

    try {
      // Get all LinkedIn accounts
      const accounts = await prisma.linkedInAccount.findMany({
        select: { id: true, profileName: true },
      });

      console.log(`[Cron] Found ${accounts.length} LinkedIn accounts to reset`);

      let resetCount = 0;
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      // Reset daily usage for each account
      for (const account of accounts) {
        try {
          // Delete old daily usage records (older than today)
          const deleted = await prisma.dailyAccountUsage.deleteMany({
            where: {
              linkedInAccountId: account.id,
              date: { lt: today },
            },
          });

          // Ensure today's record exists (will be created on first use, but we can pre-create it)
          await prisma.dailyAccountUsage.upsert({
            where: {
              linkedInAccountId_date: {
                linkedInAccountId: account.id,
                date: today,
              },
            },
            create: {
              linkedInAccountId: account.id,
              date: today,
              connectionsSent: 0,
              inMailsSent: 0,
              messagesSent: 0,
            },
            update: {
              // Reset counts if record exists from previous day
              connectionsSent: 0,
              inMailsSent: 0,
              messagesSent: 0,
            },
          });

          resetCount++;
        } catch (error: any) {
          console.error(`[Cron] Error resetting limits for account ${account.id}:`, error.message);
        }
      }

      const duration = Date.now() - startTime;
      console.log(`[Cron] ✅ Daily limits reset completed: ${resetCount}/${accounts.length} accounts reset in ${duration}ms`);
    } catch (error: any) {
      console.error('[Cron] ❌ Daily limits reset failed:', error.message);
      console.error('[Cron] Error stack:', error.stack);
    }
  }, {
    timezone: 'UTC', // Run at midnight UTC
  });

  console.log('✅ Daily limits reset cron job started (runs daily at midnight UTC)');
}
