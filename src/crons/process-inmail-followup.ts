import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { inmailService } from '../modules/inmail/inmail.service.js';

/**
 * Step 9: InMail Follow-Up Cron Job
 * 
 * What It Does (In Plain English):
 * This cron job checks for InMails that were sent 7+ days ago with no reply.
 * It updates their status to "INMAIL_FOLLOW_UP" so they can be followed up on.
 * Optionally, it can regenerate new InMail content for the follow-up.
 * 
 * How It Works:
 * C. InMail Follow-Ups
 *    1. Check for No Responses - Searches for:
 *       - Status = "INMAIL_SENT"
 *       - inmailSent = true
 *       - inmailSentAt < 7 days ago
 *       - hasReplied = false
 * 
 *    2. For Each Prospect:
 *       - Status → "INMAIL_FOLLOW_UP"
 *       - Calculate next follow-up date
 * 
 * The webhook handler updates:
 *    - If they reply → Status becomes "REPLIED"
 *    - If no reply after 7 days → Status becomes "INMAIL_FOLLOW_UP"
 * 
 * Schedule:
 * - Runs daily at 10:00 AM
 * - Can also be triggered manually
 */

// Configuration
const FOLLOW_UP_DAYS = 7; // Days to wait before marking as needing follow-up
const BATCH_SIZE = 50; // Process up to 50 prospects per run

// Track if already running to prevent overlapping executions
let isProcessing = false;

/**
 * Start the InMail Follow-Up cron job
 * Schedule: Daily at 10:00 AM
 */
export function startInmailFollowUpCron() {
  cron.schedule('0 10 * * *', async () => {
    console.log('[Step 9 InMail Follow-Up] 📋 Starting daily follow-up check...');
    await runInmailFollowUpCheck();
  });

  console.log('✅ Step 9: InMail Follow-Up cron job started');
  console.log('   Schedule: Daily at 10:00 AM');
}

/**
 * Main follow-up check function
 */
export async function runInmailFollowUpCheck(): Promise<{
  processed: number;
  markedForFollowUp: number;
  alreadyReplied: number;
  errors: string[];
}> {
  const results = {
    processed: 0,
    markedForFollowUp: 0,
    alreadyReplied: 0,
    errors: [] as string[],
  };

  // Prevent concurrent runs
  if (isProcessing) {
    console.log('[Step 9 InMail Follow-Up] ⚠️ Already processing, skipping this run');
    return results;
  }

  isProcessing = true;

  try {
    // Calculate cutoff date (7 days ago)
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - FOLLOW_UP_DAYS);

    // Find prospects who were sent InMails 7+ days ago with no reply
    const prospectsNeedingFollowUp = await prisma.prospect.findMany({
      where: {
        status: 'INMAIL_SENT',
        inmailSent: true,
        inmailSentAt: {
          lt: cutoffDate,
        },
        hasReplied: false,
      },
      select: {
        id: true,
        fullName: true,
        tenantId: true,
        inmailSentAt: true,
        status: true,
      },
      take: BATCH_SIZE,
      orderBy: {
        inmailSentAt: 'asc', // Process oldest first
      },
    });

    if (prospectsNeedingFollowUp.length === 0) {
      console.log('[Step 9 InMail Follow-Up] ✅ No InMails need follow-up');
      isProcessing = false;
      return results;
    }

    console.log(`[Step 9 InMail Follow-Up] 📋 Found ${prospectsNeedingFollowUp.length} prospects needing follow-up`);

    // Process each prospect
    for (const prospect of prospectsNeedingFollowUp) {
      results.processed++;

      try {
        // Double-check they haven't replied (webhook might have updated)
        const currentProspect = await prisma.prospect.findUnique({
          where: { id: prospect.id },
          select: { hasReplied: true, status: true },
        });

        if (currentProspect?.hasReplied) {
          console.log(`[Step 9 InMail Follow-Up] ↩️ ${prospect.fullName} has replied, skipping`);
          results.alreadyReplied++;
          continue;
        }

        if (currentProspect?.status === 'REPLIED' || currentProspect?.status === 'HOT_LEAD') {
          console.log(`[Step 9 InMail Follow-Up] ↩️ ${prospect.fullName} status is ${currentProspect.status}, skipping`);
          results.alreadyReplied++;
          continue;
        }

        // Calculate when original InMail was sent
        const daysSinceSent = Math.floor(
          (Date.now() - new Date(prospect.inmailSentAt!).getTime()) / (1000 * 60 * 60 * 24)
        );

        console.log(
          `[Step 9 InMail Follow-Up] 📝 ${prospect.fullName} - Sent ${daysSinceSent} days ago, marking for follow-up`
        );

        // Update status to INMAIL_FOLLOW_UP
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            status: 'INMAIL_FOLLOW_UP',
            nextFollowUpDate: new Date(), // Follow up now
          },
        });

        results.markedForFollowUp++;

        console.log(`[Step 9 InMail Follow-Up] ✅ Marked ${prospect.fullName} for follow-up`);
      } catch (error: any) {
        console.error(`[Step 9 InMail Follow-Up] ❌ Error processing ${prospect.fullName}:`, error.message);
        results.errors.push(`${prospect.fullName}: ${error.message}`);
      }
    }

    // Log summary
    console.log(`[Step 9 InMail Follow-Up] 📊 Follow-up check complete:`, {
      processed: results.processed,
      markedForFollowUp: results.markedForFollowUp,
      alreadyReplied: results.alreadyReplied,
    });

    return results;
  } catch (error: any) {
    console.error('[Step 9 InMail Follow-Up] ❌ Job failed:', error.message);
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * Generate follow-up InMail content and send
 * This is used when you want to auto-send a follow-up
 */
export async function processFollowUpInmail(
  prospectId: string,
  tenantId: string
): Promise<{
  success: boolean;
  message: string;
}> {
  try {
    // Generate new follow-up InMail content
    console.log(`[Step 9 InMail Follow-Up] Generating follow-up InMail for prospect ${prospectId}...`);

    const generateResult = await inmailService.generateFollowUpInmail(prospectId, tenantId);

    if (!generateResult.success) {
      return {
        success: false,
        message: `Failed to generate follow-up: ${generateResult.error}`,
      };
    }

    console.log('[Step 9 InMail Follow-Up] ✅ Follow-up InMail generated');

    // Send the follow-up
    const sendResult = await inmailService.sendInmail(prospectId, tenantId);

    if (!sendResult.success) {
      return {
        success: false,
        message: `Generated but failed to send: ${sendResult.error}`,
      };
    }

    return {
      success: true,
      message: 'Follow-up InMail generated and sent successfully',
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Error: ${error.message}`,
    };
  }
}

/**
 * Manual trigger function for API endpoint
 */
export async function triggerInmailFollowUpCheck(): Promise<{
  success: boolean;
  message: string;
  results?: {
    processed: number;
    markedForFollowUp: number;
    alreadyReplied: number;
    errors: string[];
  };
}> {
  try {
    console.log('[Step 9 InMail Follow-Up] 🚀 Manual follow-up check triggered');
    const results = await runInmailFollowUpCheck();

    return {
      success: true,
      message: `Follow-up check complete: ${results.markedForFollowUp} marked for follow-up, ${results.alreadyReplied} already replied`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Follow-up check failed: ${error.message}`,
    };
  }
}

/**
 * Get follow-up stats for dashboard
 */
export async function getFollowUpStats(tenantId: string): Promise<{
  needingFollowUp: number;
  followedUp: number;
  totalSent: number;
  responseRate: number;
}> {
  const [needingFollowUp, sent, replied] = await Promise.all([
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'INMAIL_FOLLOW_UP',
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        inmailSent: true,
        isOpenProfile: true,
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        inmailSent: true,
        isOpenProfile: true,
        hasReplied: true,
      },
    }),
  ]);

  const responseRate = sent > 0 ? Math.round((replied / sent) * 100) : 0;

  return {
    needingFollowUp,
    followedUp: replied,
    totalSent: sent,
    responseRate,
  };
}

