import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { linkedinService } from '../modules/linkedin/linkedin.service.js';

/**
 * Step 3: Enrich Accepted Connections Cron Job
 * 
 * What It Does:
 * After someone accepts a connection request, LinkedIn gives them a special ID (attendee_id).
 * This cron job collects that ID so we can send them messages later.
 * 
 * How It Works:
 * 1. Find New Acceptances - Searches database for:
 *    - Status = "ACCEPTED_REQUEST"
 *    - getRequest = "Null" (meaning not enriched yet)
 *    - Has a LinkedIn URL
 * 
 * 2. Call Unipile - For each person, makes a GET request:
 *    GET /api/v1/users/[person-id]?account_id=[your-account]
 * 
 * 3. Extract the ID - Gets the attendee_id from Unipile's response
 * 
 * 4. Update Database - Saves:
 *    - attendeeId - The special LinkedIn ID
 *    - getRequest = "Enriched after accepted"
 * 
 * 5. Trigger Message Creation - Now that we have their ID, the custom message flow can work
 * 
 * Why This Matters:
 * Without the attendee_id, you cannot send LinkedIn messages through Unipile's API.
 * It's like needing someone's phone number before you can text them.
 * 
 * Schedule: Runs every 30 minutes
 */

const BATCH_SIZE = 20; // Process 20 prospects at a time
const DELAY_BETWEEN_REQUESTS_MS = 2000; // 2 seconds between API calls to avoid rate limiting

export function startEnrichAcceptedConnectionsCron() {
  // Run every 30 minutes
  cron.schedule('*/30 * * * *', async () => {
    console.log('[Step 3 Cron] 🔄 Starting accepted connections enrichment...');
    
    try {
      await enrichAcceptedConnections();
    } catch (error: any) {
      console.error('[Step 3 Cron] ❌ Enrichment failed:', error.message);
    }
  });

  console.log('✅ Step 3: Enrich Accepted Connections cron job started (runs every 30 minutes)');
}

/**
 * Main enrichment function - can also be called manually
 */
export async function enrichAcceptedConnections(): Promise<{
  processed: number;
  enriched: number;
  failed: number;
  errors: string[];
}> {
  const results = {
    processed: 0,
    enriched: 0,
    failed: 0,
    errors: [] as string[],
  };

  try {
    // Step 1: Find prospects that need enrichment
    // Any connected prospect without attendeeId needs enrichment
    // This includes: ACCEPTED_REQUEST, CONNECTED, MESSAGE_X_SENT, REPLIED, etc.
    const prospectsToEnrich = await prisma.prospect.findMany({
      where: {
        // Must have a connected status (not just in pipeline or scraped)
        status: {
          in: [
            'ACCEPTED_REQUEST',
            'CONNECTED', 
            'MESSAGE_1_SENT',
            'MESSAGE_2_SENT', 
            'MESSAGE_3_SENT',
            'REPLIED',
            'HOT_LEAD',
            'QUALIFICATION',
          ],
        },
        // Must NOT have attendeeId yet (needs enrichment)
        OR: [
          { attendeeId: null },
          { attendeeId: '' },
        ],
        linkedInUrl: {
          not: '',
        },
        // Must have a LinkedIn account associated
        linkedInAccountId: {
          not: null,
        },
      },
      include: {
        linkedInAccount: {
          select: {
            id: true,
            unipileId: true,
            isActive: true,
            status: true,
          },
        },
      },
      take: BATCH_SIZE,
      orderBy: {
        connectionAcceptedAt: 'asc', // Process oldest first
      },
    });

    if (prospectsToEnrich.length === 0) {
      console.log('[Step 3 Cron] ✅ No prospects need enrichment');
      return results;
    }

    console.log(`[Step 3 Cron] 📋 Found ${prospectsToEnrich.length} prospects to enrich`);

    // Step 2: Process each prospect
    for (const prospect of prospectsToEnrich) {
      results.processed++;

      try {
        // Skip if LinkedIn account is not active
        if (!prospect.linkedInAccount?.isActive || prospect.linkedInAccount?.status !== 'OK') {
          console.log(`[Step 3 Cron] ⚠️ Skipping ${prospect.fullName} - LinkedIn account not active`);
          results.failed++;
          results.errors.push(`${prospect.fullName}: LinkedIn account not active`);
          continue;
        }

        if (!prospect.linkedInAccount?.unipileId) {
          console.log(`[Step 3 Cron] ⚠️ Skipping ${prospect.fullName} - No Unipile ID`);
          results.failed++;
          results.errors.push(`${prospect.fullName}: No Unipile ID for LinkedIn account`);
          continue;
        }

        // Extract provider ID from prospect
        // Try linkedInId first, then extract from URL
        let providerId = prospect.linkedInId;
        
        if (!providerId && prospect.linkedInUrl) {
          // Extract from URL: https://linkedin.com/in/username or https://www.linkedin.com/in/username
          const urlMatch = prospect.linkedInUrl.match(/linkedin\.com\/in\/([^\/\?]+)/);
          if (urlMatch) {
            providerId = urlMatch[1];
          }
        }

        if (!providerId) {
          console.log(`[Step 3 Cron] ⚠️ Skipping ${prospect.fullName} - Cannot extract provider ID`);
          results.failed++;
          results.errors.push(`${prospect.fullName}: Cannot extract LinkedIn provider ID`);
          continue;
        }

        console.log(`[Step 3 Cron] 🔍 Enriching ${prospect.fullName} (${providerId})...`);

        // Step 3: Call Unipile API to get user profile with attendee_id
        const profileResult = await linkedinService.getUserProfile({
          providerId,
          accountId: prospect.linkedInAccount.unipileId,
        });

        if (!profileResult.success || !profileResult.profile) {
          console.log(`[Step 3 Cron] ⚠️ Failed to get profile for ${prospect.fullName}: ${profileResult.error}`);
          results.failed++;
          results.errors.push(`${prospect.fullName}: ${profileResult.error}`);
          
          // Add delay even on failure
          await delay(DELAY_BETWEEN_REQUESTS_MS);
          continue;
        }

        // Step 4: Extract attendee_id or use provider_id (linkedInId) as fallback
        // NOTE: Unipile messages use 'attendee_provider_id' which is the same as linkedInId/provider_id
        // The separate 'attendee_id' may not always be returned, but provider_id works for messaging
        const attendeeId = profileResult.profile.attendee_id || 
                          profileResult.profile.provider_id || 
                          prospect.linkedInId ||
                          providerId;

        if (!attendeeId) {
          console.log(`[Step 3 Cron] ⚠️ No attendee_id or provider_id found for ${prospect.fullName}`);
          
          // Still mark as processed to avoid infinite retries
          // But use a different status to indicate partial enrichment
          await prisma.prospect.update({
            where: { id: prospect.id },
            data: {
              getRequest: 'Enriched - No ID found',
              // Update any additional profile data we got
              ...(profileResult.profile.headline && !prospect.headline && { headline: profileResult.profile.headline }),
              ...(profileResult.profile.avatar_url && !prospect.avatarUrl && { avatarUrl: profileResult.profile.avatar_url }),
            },
          });
          
          results.failed++;
          results.errors.push(`${prospect.fullName}: No attendee_id or provider_id in response`);
          await delay(DELAY_BETWEEN_REQUESTS_MS);
          continue;
        }

        // Success! Update prospect with attendee_id
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            attendeeId: attendeeId,
            // Update getRequest based on current status
            getRequest: prospect.status === 'ACCEPTED_REQUEST' 
              ? 'Enriched after accepted' 
              : 'Enriched - Has attendeeId',
            // Also update any missing profile data
            ...(profileResult.profile.headline && !prospect.headline && { headline: profileResult.profile.headline }),
            ...(profileResult.profile.avatar_url && !prospect.avatarUrl && { avatarUrl: profileResult.profile.avatar_url }),
            ...(profileResult.profile.provider_id && !prospect.linkedInId && { linkedInId: profileResult.profile.provider_id }),
          },
        });

        const idSource = profileResult.profile.attendee_id ? 'attendee_id' : 
                        profileResult.profile.provider_id ? 'provider_id' : 'linkedInId';
        console.log(`[Step 3 Cron] ✅ Enriched ${prospect.fullName} (status: ${prospect.status}) - attendeeId: ${attendeeId} (from ${idSource})`);
        results.enriched++;

        // Add delay between requests to avoid rate limiting
        await delay(DELAY_BETWEEN_REQUESTS_MS);

      } catch (error: any) {
        console.error(`[Step 3 Cron] ❌ Error processing ${prospect.fullName}:`, error.message);
        results.failed++;
        results.errors.push(`${prospect.fullName}: ${error.message}`);
        
        // Continue to next prospect even if one fails
        await delay(DELAY_BETWEEN_REQUESTS_MS);
      }
    }

    // Log summary
    console.log(`[Step 3 Cron] 📊 Enrichment complete:`, {
      processed: results.processed,
      enriched: results.enriched,
      failed: results.failed,
    });

    return results;

  } catch (error: any) {
    console.error('[Step 3 Cron] ❌ Enrichment job failed:', error.message);
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  }
}

/**
 * Helper function for delays
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Manual trigger function for API endpoint
 * Allows triggering enrichment on-demand
 */
export async function triggerEnrichment(): Promise<{
  success: boolean;
  message: string;
  results?: {
    processed: number;
    enriched: number;
    failed: number;
    errors: string[];
  };
}> {
  try {
    console.log('[Step 3] 🚀 Manual enrichment triggered');
    const results = await enrichAcceptedConnections();
    
    return {
      success: true,
      message: `Enrichment complete: ${results.enriched} enriched, ${results.failed} failed out of ${results.processed} processed`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Enrichment failed: ${error.message}`,
    };
  }
}

