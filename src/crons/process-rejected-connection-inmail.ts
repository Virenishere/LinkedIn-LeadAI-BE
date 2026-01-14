import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { inmailService } from '../modules/inmail/inmail.service.js';
import { aiConfig } from '../config/openai.js';

/**
 * Step 9E: Rejected Connection → PAID InMail Router
 * 
 * What It Does:
 * Automatically routes prospects with rejected/failed connection requests to PAID InMail flow.
 * This allows us to reach out to closed profiles that didn't accept our connection request.
 * 
 * Key Decision Logic:
 * - Status = "CONNECTION_REQUEST_FAILED" OR "CONNECTION_PENDING" (7+ days old)
 * - isOpenProfile = false (closed profiles - need PAID InMail credits)
 * - Has profile analysis (profileSummary not null)
 * - No InMail sent yet (inmailSent = false)
 * - No InMail content generated yet (inmailSubject is null)
 * 
 * Process:
 * 1. Find prospects matching criteria
 * 2. Generate InMail content (subject + message) using AI
 * 3. Update status to "INMAIL_READY_TO_REVIEW" (PAID InMail flow)
 * 
 * Schedule: Runs daily at 11:00 AM (after connection request processing)
 */

// Configuration
const BATCH_SIZE = 10; // Process up to 10 prospects per run
const CONNECTION_PENDING_DAYS = 7; // Days to wait before routing CONNECTION_PENDING to InMail
const DELAY_BETWEEN_PROSPECTS_MS = 2000; // 2 seconds between AI calls

// Track if already running to prevent overlapping executions
let isProcessing = false;

/**
 * Start the Rejected Connection → InMail Router cron job
 * Schedule: Daily at 11:00 AM
 */
export function startRejectedConnectionInmailRouter() {
  // Run daily at 11:00 AM
  cron.schedule('0 11 * * *', async () => {
    console.log('[Rejected Connection → InMail Router] 🔄 Starting daily routing...');
    await runRejectedConnectionInmailRouting();
  });

  console.log('✅ Step 9E: Rejected Connection → PAID InMail Router cron started');
  console.log('   Schedule: Daily at 11:00 AM');
}

/**
 * Main routing function
 */
export async function runRejectedConnectionInmailRouting(): Promise<{
  processed: number;
  routed: number;
  failed: number;
  skipped: number;
  errors: string[];
}> {
  const results = {
    processed: 0,
    routed: 0,
    failed: 0,
    skipped: 0,
    errors: [] as string[],
  };

  // Prevent concurrent runs
  if (isProcessing) {
    console.log('[Rejected Connection → InMail Router] ⚠️ Already processing, skipping this run');
    return results;
  }

  isProcessing = true;

  try {
    // Check if AI is available
    if (!aiConfig.enabled) {
      console.error('[Rejected Connection → InMail Router] ❌ AI features not available. Check API key configuration.');
      results.errors.push('AI features not configured');
      isProcessing = false;
      return results;
    }

    // Calculate cutoff date for CONNECTION_PENDING (7 days ago)
    const pendingCutoffDate = new Date();
    pendingCutoffDate.setDate(pendingCutoffDate.getDate() - CONNECTION_PENDING_DAYS);

    // Find prospects that need routing to InMail
    const prospectsToRoute = await findProspectsForInmailRouting(pendingCutoffDate);

    if (prospectsToRoute.length === 0) {
      console.log('[Rejected Connection → InMail Router] ✅ No prospects need routing to InMail');
      isProcessing = false;
      return results;
    }

    console.log(`[Rejected Connection → InMail Router] 📋 Found ${prospectsToRoute.length} prospects to route to PAID InMail`);

    // Process each prospect
    for (const prospect of prospectsToRoute) {
      results.processed++;

      try {
        // Skip if already has InMail content
        if (prospect.inmailSubject && prospect.inmailMessage) {
          console.log(`[Rejected Connection → InMail Router] ⏭️ ${prospect.fullName} already has InMail content, skipping generation`);
          results.skipped++;
          continue;
        }

        // Skip if no profile analysis
        if (!prospect.profileSummary) {
          console.log(`[Rejected Connection → InMail Router] ⏭️ ${prospect.fullName} has no profile analysis, skipping`);
          results.skipped++;
          continue;
        }

        console.log(`[Rejected Connection → InMail Router] 🔄 Routing ${prospect.fullName} to PAID InMail...`);

        // Generate InMail content
        const generateResult = await inmailService.generateInmailContent(prospect.id, prospect.tenantId);

        if (generateResult.success) {
          // Update status to INMAIL_READY_TO_REVIEW (PAID InMail flow)
          await prisma.prospect.update({
            where: { id: prospect.id },
            data: {
              status: 'INMAIL_READY_TO_REVIEW',
              // Keep isOpenProfile = false (closed profile, needs PAID credits)
            },
          });

          console.log(`[Rejected Connection → InMail Router] ✅ Routed ${prospect.fullName} to PAID InMail flow`);
          results.routed++;
        } else {
          console.error(`[Rejected Connection → InMail Router] ❌ Failed to generate InMail for ${prospect.fullName}: ${generateResult.error}`);
          results.failed++;
          results.errors.push(`${prospect.fullName}: ${generateResult.error}`);
        }

        // Delay between prospects
        if (results.processed < prospectsToRoute.length) {
          await delay(DELAY_BETWEEN_PROSPECTS_MS);
        }
      } catch (error: any) {
        console.error(`[Rejected Connection → InMail Router] ❌ Error routing ${prospect.fullName}:`, error.message);
        results.failed++;
        results.errors.push(`${prospect.fullName}: ${error.message}`);
        await delay(DELAY_BETWEEN_PROSPECTS_MS);
      }
    }

    // Log summary
    console.log(`[Rejected Connection → InMail Router] 📊 Routing complete:`, {
      processed: results.processed,
      routed: results.routed,
      failed: results.failed,
      skipped: results.skipped,
    });

    return results;
  } catch (error: any) {
    console.error('[Rejected Connection → InMail Router] ❌ Job failed:', error.message);
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * Find prospects that should be routed to PAID InMail
 * 
 * Criteria:
 * - Status = "CONNECTION_REQUEST_FAILED" OR "CONNECTION_PENDING" (7+ days old)
 * - isOpenProfile = false (closed profiles only)
 * - Has profile analysis (profileSummary not null)
 * - No InMail sent yet (inmailSent = false)
 * - No InMail content generated yet (inmailSubject is null)
 */
async function findProspectsForInmailRouting(pendingCutoffDate: Date): Promise<any[]> {
  const prospects = await prisma.prospect.findMany({
    where: {
      OR: [
        // Failed connection requests
        {
          status: 'CONNECTION_REQUEST_FAILED',
        },
        // Pending connection requests older than 7 days
        {
          status: 'CONNECTION_PENDING',
          connectionSentAt: {
            lte: pendingCutoffDate,
          },
        },
      ],
      isOpenProfile: false, // Closed profiles only (need PAID InMail credits)
      profileSummary: { not: null }, // Must have profile analysis
      inmailSent: false, // Haven't sent InMail yet
      inmailSubject: null, // No InMail content generated yet
      linkedInUrl: { not: '' }, // Must have LinkedIn URL
    },
    select: {
      id: true,
      fullName: true,
      tenantId: true,
      status: true,
      profileSummary: true,
      inmailSubject: true,
      inmailMessage: true,
      connectionSentAt: true,
    },
    take: BATCH_SIZE,
    orderBy: {
      connectionSentAt: 'asc', // Process oldest first
    },
  });

  return prospects;
}

/**
 * Manual trigger function for API endpoint
 */
export async function triggerRejectedConnectionInmailRouting(): Promise<{
  success: boolean;
  message: string;
  results?: {
    processed: number;
    routed: number;
    failed: number;
    skipped: number;
    errors: string[];
  };
}> {
  try {
    console.log('[Rejected Connection → InMail Router] 🚀 Manual routing triggered');
    const results = await runRejectedConnectionInmailRouting();

    return {
      success: true,
      message: `Routing complete: ${results.routed} routed, ${results.failed} failed, ${results.skipped} skipped out of ${results.processed} processed`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Routing failed: ${error.message}`,
    };
  }
}

/**
 * Helper delay function
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

