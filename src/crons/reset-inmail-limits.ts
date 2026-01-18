import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';

/**
 * Cron Job: Reset Daily InMail Limits
 * 
 * Runs every hour to check and reset InMail counters for accounts
 * that have passed the 24-hour mark since last reset.
 * 
 * This ensures the daily 10 InMail limit is properly enforced per account.
 */

export function startResetInmailLimitsCron() {
  // Run every hour to check for accounts needing reset
  cron.schedule('0 * * * *', async () => {
    console.log('[InMail Limits] Checking for accounts needing daily reset...');
    await resetInmailLimits();
  });

  console.log('✅ InMail daily limits reset cron job started (runs hourly)');
}

/**
 * Reset InMail counters for accounts that have passed 24 hours
 */
export async function resetInmailLimits(): Promise<{
  checked: number;
  reset: number;
}> {
  const results = {
    checked: 0,
    reset: 0,
  };

  try {
    const now = new Date();
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    // Find accounts that need reset (last reset > 24 hours ago)
    const accountsToReset = await prisma.linkedInAccount.findMany({
      where: {
        isActive: true,
        lastInmailResetAt: {
          lte: twentyFourHoursAgo,
        },
        inmailsSentToday: {
          gt: 0, // Only reset if they've sent InMails
        },
      },
      select: {
        id: true,
        profileName: true,
        inmailsSentToday: true,
        lastInmailResetAt: true,
      },
    });

    results.checked = accountsToReset.length;

    if (accountsToReset.length === 0) {
      console.log('[InMail Limits] No accounts need reset');
      return results;
    }

    console.log(`[InMail Limits] Found ${accountsToReset.length} accounts needing reset`);

    // Reset each account
    for (const account of accountsToReset) {
      try {
        await prisma.linkedInAccount.update({
          where: { id: account.id },
          data: {
            inmailsSentToday: 0,
            lastInmailResetAt: now,
          },
        });

        console.log(
          `[InMail Limits] ✅ Reset ${account.profileName || account.id}: ` +
          `${account.inmailsSentToday} InMails sent in last period`
        );

        results.reset++;
      } catch (error: any) {
        console.error(
          `[InMail Limits] Error resetting account ${account.id}:`,
          error.message
        );
      }
    }

    console.log(
      `[InMail Limits] ✅ Reset complete: ${results.reset}/${results.checked} accounts reset`
    );

    return results;
  } catch (error: any) {
    console.error('[InMail Limits] Reset job failed:', error.message);
    return results;
  }
}

/**
 * Manual trigger for API endpoint
 */
export async function triggerInmailLimitReset(): Promise<{
  success: boolean;
  message: string;
  results?: {
    checked: number;
    reset: number;
  };
}> {
  try {
    console.log('[InMail Limits] 🚀 Manual reset triggered');
    const results = await resetInmailLimits();

    return {
      success: true,
      message: `Reset complete: ${results.reset} accounts reset out of ${results.checked} checked`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Reset failed: ${error.message}`,
    };
  }
}
