import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { automationService } from '../modules/automation/automation.service.js';
import { linkedinService } from '../modules/linkedin/linkedin.service.js';
import { postEngagementService } from '../modules/linkedin/post-engagement.service.js';
import { connectionService } from '../modules/connections/connection.service.js';
import { updateDailyStats } from '../modules/linkedin/linkedin-scraping.controller.js';
import { getLimitsForAccount } from '../config/linkedin-limits.js';

/**
 * Step 4: Sending Connection Requests - The "Introducer"
 * 
 * This cron job handles automated LinkedIn connection requests with:
 * - Hourly limits (13-15 per hour)
 * - Daily limits (30-35 per day max)
 * - Random delays (2-3 minutes between requests)
 * - Post liking (top 2 posts after sending request)
 * - Self-restart logic (processes next person after each request)
 * 
 * Triggers:
 * - 9:00 AM (Mon-Sat)
 * - 12:30 PM (Mon-Sat)  
 * - 3:58 PM (Mon-Sat)
 */

// Flag to track if processing is currently running (for self-restart)
let isProcessing = false;

/**
 * Get random integer between min and max (inclusive)
 */
function getRandomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Generate random hourly limit (13-15)
 */
function getRandomHourlyLimit(): number {
  return getRandomInt(13, 15);
}

/**
 * Generate random daily limit (30-35)
 */
function getRandomDailyLimit(): number {
  return getRandomInt(30, 35);
}

/**
 * Wait for specified milliseconds
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Get random delay between 2-3 minutes (120,000 - 180,000 ms)
 */
function getHumanLikeDelay(): number {
  return getRandomInt(120000, 180000); // 2-3 minutes in milliseconds
}

/**
 * Shuffle array to randomize order (Fisher-Yates algorithm)
 */
function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Check if it's a weekday (Mon-Sun, including Sunday)
 * For testing: Allow automation to run on all days including Sunday
 */
function isWeekday(): boolean {
  // Allow all days including Sunday (0) for testing
  return true; // 0=Sunday, 1=Monday, ..., 6=Saturday - all allowed now
}

/**
 * Get or create daily usage record with hourly tracking
 */
async function getOrCreateDailyUsage(linkedInAccountId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const now = new Date();
  const currentHour = now.getHours();
  
  // Get existing usage or create new one
  let usage = await prisma.dailyAccountUsage.findUnique({
    where: {
      linkedInAccountId_date: {
        linkedInAccountId,
        date: today,
      },
    },
  });
  
  if (!usage) {
    // Create new daily usage with random limits
    usage = await prisma.dailyAccountUsage.create({
      data: {
        linkedInAccountId,
        date: today,
        connectionsSent: 0,
        hourlyConnectionsSent: 0,
        lastHourlyResetAt: now,
        hourlyLimit: getRandomHourlyLimit(),
        dailyLimit: getRandomDailyLimit(),
        postsLikedToday: 0,
      },
    });
    console.log(`[Cron] Created new daily usage with hourly limit: ${usage.hourlyLimit}, daily limit: ${usage.dailyLimit}`);
  } else {
    // Check if we need to reset hourly count
    const lastReset = usage.lastHourlyResetAt || usage.createdAt;
    const lastResetHour = lastReset.getHours();
    
    if (lastResetHour !== currentHour) {
      // New hour - reset hourly count and set new random hourly limit
      const newHourlyLimit = getRandomHourlyLimit();
      usage = await prisma.dailyAccountUsage.update({
        where: { id: usage.id },
        data: {
          hourlyConnectionsSent: 0,
          lastHourlyResetAt: now,
          hourlyLimit: newHourlyLimit,
        },
      });
      console.log(`[Cron] Reset hourly count. New hourly limit: ${newHourlyLimit}`);
    }
  }
  
  return usage;
}

/**
 * Get weekly connection requests sent (last 7 days)
 * Exported for use in automation service
 */
export async function getWeeklyConnectionsSent(linkedInAccountId: string): Promise<number> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  
  // Get all daily usage records for the last 7 days
  const weeklyUsage = await prisma.dailyAccountUsage.findMany({
    where: {
      linkedInAccountId,
      date: {
        gte: sevenDaysAgo,
        lte: today,
      },
    },
    select: {
      connectionsSent: true,
    },
  });
  
  // Sum all connections sent in the last 7 days
  const weeklySent = weeklyUsage.reduce((sum, usage) => sum + (usage.connectionsSent || 0), 0);
  
  return weeklySent;
}

/**
 * Get weekly connection limit for account type
 * Exported for use in automation service
 */
export async function getWeeklyLimit(linkedInAccountId: string): Promise<number> {
  const account = await prisma.linkedInAccount.findUnique({
    where: { id: linkedInAccountId },
    select: { accountType: true },
  });
  
  if (!account) {
    return 60; // Default to BASIC weekly limit
  }
  
  const limits = getLimitsForAccount(account.accountType || 'BASIC');
  return limits.weeklyConnectionRequests || 60;
}

/**
 * Check if we can send more connection requests (hourly + daily + weekly limits)
 */
async function canSendMoreRequests(linkedInAccountId: string): Promise<{
  canSend: boolean;
  reason?: string;
  remainingHourly: number;
  remainingDaily: number;
  remainingWeekly: number;
}> {
  const usage = await getOrCreateDailyUsage(linkedInAccountId);
  
  const hourlyLimit = usage.hourlyLimit || 15;
  const dailyLimit = usage.dailyLimit || 35;
  const hourlySent = usage.hourlyConnectionsSent || 0;
  const dailySent = usage.connectionsSent || 0;
  
  // Get weekly limits and usage
  const weeklyLimit = await getWeeklyLimit(linkedInAccountId);
  const weeklySent = await getWeeklyConnectionsSent(linkedInAccountId);
  
  const remainingHourly = Math.max(0, hourlyLimit - hourlySent);
  const remainingDaily = Math.max(0, dailyLimit - dailySent);
  const remainingWeekly = Math.max(0, weeklyLimit - weeklySent);
  
  // Check weekly limit FIRST (most restrictive)
  if (remainingWeekly <= 0) {
    return {
      canSend: false,
      reason: `Weekly limit reached (${weeklySent}/${weeklyLimit}). LinkedIn allows connecting with only a certain number of people weekly. Please wait until next week.`,
      remainingHourly,
      remainingDaily,
      remainingWeekly: 0,
    };
  }
  
  if (remainingDaily <= 0) {
    return {
      canSend: false,
      reason: `Daily limit reached (${dailySent}/${dailyLimit})`,
      remainingHourly,
      remainingDaily: 0,
      remainingWeekly,
    };
  }
  
  if (remainingHourly <= 0) {
    return {
      canSend: false,
      reason: `Hourly limit reached (${hourlySent}/${hourlyLimit}). Will reset next hour.`,
      remainingHourly: 0,
      remainingDaily,
      remainingWeekly,
    };
  }
  
  return {
    canSend: true,
    remainingHourly,
    remainingDaily,
    remainingWeekly,
  };
}

/**
 * Increment connection counts (both hourly and daily)
 */
async function incrementConnectionCounts(linkedInAccountId: string): Promise<void> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  await prisma.dailyAccountUsage.update({
    where: {
      linkedInAccountId_date: {
        linkedInAccountId,
        date: today,
      },
    },
    data: {
      connectionsSent: { increment: 1 },
      hourlyConnectionsSent: { increment: 1 },
    },
  });
}

/**
 * Find ONE prospect in the queue for connection request (Step 4B)
 * If no prospects in database, search LinkedIn for new ones
 */
async function findProspectInQueue(tenantId: string, linkedInAccountId: string, automation?: any): Promise<any | null> {
  // Look for prospects with REQUEST_IN_QUEUE status first
  let prospect = await prisma.prospect.findFirst({
    where: {
      tenantId,
      linkedInAccountId,
      status: 'REQUEST_IN_QUEUE',
      linkedInUrl: { not: '' },
    },
    orderBy: { createdAt: 'asc' }, // FIFO order
    take: 1,
  });
  
  // If no REQUEST_IN_QUEUE prospects, look for IN_PIPELINE or SCRAPED (legacy)
  // Prioritize prospects linked to this automation, but also check others
  if (!prospect) {
    const whereClause: any = {
      tenantId,
      OR: [
        { linkedInAccountId, status: 'IN_PIPELINE' },
        { linkedInAccountId, status: 'SCRAPED' },
        { linkedInAccountId, status: 'ENRICHED' },
      ],
      linkedInUrl: { not: '' },
      connectionSentAt: null, // Never sent a connection request
    };

    // Prefer prospects linked to this automation if automation is provided
    if (automation) {
      whereClause.OR = [
        { linkedInAccountId, status: 'SCRAPED', connectionAutomationId: automation.id },
        { linkedInAccountId, status: 'IN_PIPELINE', connectionAutomationId: automation.id },
        { linkedInAccountId, status: 'ENRICHED', connectionAutomationId: automation.id },
        // Also include SCRAPED prospects without connectionAutomationId (will link them below)
        { linkedInAccountId, status: 'SCRAPED', connectionAutomationId: null },
        { linkedInAccountId, status: 'SCRAPED' }, // Fallback to any SCRAPED
        { linkedInAccountId, status: 'IN_PIPELINE' }, // Fallback to any IN_PIPELINE
        { linkedInAccountId, status: 'ENRICHED' }, // Fallback to any ENRICHED
      ];
    }

    prospect = await prisma.prospect.findFirst({
      where: whereClause,
      orderBy: { createdAt: 'asc' },
      take: 1,
    });
    
    // If we found a prospect without connectionAutomationId, link it to this automation
    if (prospect && automation && !prospect.connectionAutomationId) {
      try {
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            connectionAutomationId: automation.id,
            linkedInAccountId: automation.linkedInAccountId, // Update account if different
          },
        });
        console.log(`[Cron] Linked prospect ${prospect.fullName} to automation ${automation.id}`);
      } catch (updateError: any) {
        console.log(`[Cron] Failed to link prospect to automation: ${updateError.message}`);
      }
    }
  }
  
  // Always check if we need to build up the queue buffer (even during cooldown)
  // This ensures we have prospects ready when cooldown ends
  if (automation) {
    // Check how many SCRAPED prospects we have in queue for this automation
    const scrapedCount = await prisma.prospect.count({
      where: {
        tenantId,
        linkedInAccountId,
        status: 'SCRAPED',
        connectionAutomationId: automation.id,
        connectionSentAt: null,
      },
    });

    // If we found a prospect, return it. But also search in background if buffer is low
    // If no prospect found, definitely search (unless buffer is already sufficient)
    if (!prospect || scrapedCount < 10) {
      if (scrapedCount < 10) {
        console.log(`[Cron] Queue has ${scrapedCount} prospects. Building buffer - searching LinkedIn for new prospects...`);
        const newlySearchedProspect = await searchAndSaveNewProspect(automation);
        
        // If we didn't have a prospect before, use the newly searched one
        if (!prospect && newlySearchedProspect) {
          prospect = newlySearchedProspect;
        }
        // If we already had a prospect, the search still runs to build buffer for next time
      } else if (!prospect) {
        console.log(`[Cron] No prospect found and queue has ${scrapedCount} prospects. Searching for more...`);
        prospect = await searchAndSaveNewProspect(automation);
      } else {
        console.log(`[Cron] Found prospect and queue has ${scrapedCount} prospects. Sufficient buffer.`);
      }
    }
  }
  
  return prospect;
}

/**
 * Search LinkedIn for new prospects and save them to database
 * 
 * Flow:
 * 1. Check if queue is empty (called from findProspectInQueue)
 * 2. Search LinkedIn with current offset
 * 3. Save all new prospects found
 * 4. Return first eligible prospect
 * 5. Always increment offset after searching (even if all were duplicates)
 * 
 * Exported for use in API endpoints
 */
export async function searchAndSaveNewProspect(automation: any): Promise<any | null> {
  try {
    // Build search filters from automation settings
    const hasKeywords = automation.keywords && automation.keywords.trim().length > 0;
    const hasValidLocation = automation.locations && (
      automation.locations.startsWith('urn:li:geo:') || 
      automation.locations.startsWith('urn:li:fsd_geo:')
    );
    const hasValidIndustry = automation.industries && (
      automation.industries.startsWith('urn:li:fsd_industry:') || 
      automation.industries.startsWith('urn:li:industry:')
    );

    if (!hasKeywords && !hasValidLocation && !hasValidIndustry) {
      console.log(`[Cron] No valid search filters for automation ${automation.id}`);
      return null;
    }

    // Get fresh automation data to ensure we have latest offset and cursor
    const freshAutomation = await prisma.connectionAutomation.findUnique({
      where: { id: automation.id },
      select: { searchOffset: true, searchCursor: true },
    });

    const currentOffset = freshAutomation?.searchOffset || 0;
    const storedCursor = (freshAutomation as any)?.searchCursor || null;
    
    const searchFilters: any = {
      tenantId: automation.tenantId,
      limit: 20, // Get 20 prospects at a time
    };
    
    // Use cursor if available (more reliable than offset), otherwise use offset
    if (storedCursor) {
      searchFilters.cursor = storedCursor;
      console.log(`[Cron] Searching LinkedIn with cursor: ${storedCursor.substring(0, 20)}...`);
    } else {
      searchFilters.offset = currentOffset;
      console.log(`[Cron] Searching LinkedIn with offset ${currentOffset}...`);
    }
    
    if (hasKeywords) searchFilters.keywords = automation.keywords.trim();
    if (hasValidLocation) searchFilters.location = automation.locations;
    if (hasValidIndustry) searchFilters.industry = automation.industries;

    const searchResult = await linkedinService.searchLeads(searchFilters);

    if (!searchResult || !searchResult.results || searchResult.results.length === 0) {
      console.log(`[Cron] No new prospects found from LinkedIn search (offset ${currentOffset})`);
      // Even if no results, increment offset slightly to avoid infinite loops
      if (searchResult?.results?.length === 0 && currentOffset < 1000) {
        await prisma.connectionAutomation.update({
          where: { id: automation.id },
          data: { searchOffset: currentOffset + 20 },
        });
        console.log(`[Cron] Incremented offset to ${currentOffset + 20} (no results found)`);
      }
      return null;
    }

    console.log(`[Cron] Found ${searchResult.results.length} prospects from LinkedIn (offset ${currentOffset})`);

    let foundEligibleProspect: any = null;
    let newProspectsCreated = 0;

    // Process all prospects in the batch: save new ones, track eligible ones
    for (const searchProspect of searchResult.results) {
      const prospectUrl = searchProspect.public_profile_url || searchProspect.profile_url;
      const prospectId = searchProspect.linkedInId || searchProspect.member_urn || searchProspect.fsd_profile_id;

      if (!prospectUrl && !prospectId) {
        console.log(`[Cron] Skipping prospect with no URL or ID`);
        continue;
      }

      // Check if prospect already exists (unique constraint is on tenantId + linkedInUrl)
      // Note: Database has unique constraint on (tenantId, linkedInUrl), not per automation
      // So we need to check globally within tenant, then link to automation if needed
      const existingProspect = await prisma.prospect.findFirst({
        where: {
          tenantId: automation.tenantId,
          OR: [
            ...(prospectId ? [{ linkedInId: prospectId }] : []),
            { linkedInUrl: prospectUrl },
          ],
        },
      });

      // If prospect exists, check if it's already been contacted by THIS automation
      if (existingProspect) {
        // Check if already contacted by THIS automation specifically
        const alreadyContactedByThisAutomation = 
          (existingProspect.connectionAutomationId === automation.id && existingProspect.connectionSentAt) ||
          (existingProspect.connectionAutomationId === automation.id && (
            existingProspect.status === 'CONNECTION_PENDING' ||
            existingProspect.status === 'CONNECTED'
          ));

        // If already contacted by this automation, skip (but allow if contacted by different automation)
        if (alreadyContactedByThisAutomation) {
          // Log duplicate contacted prospect for debugging (only first few to avoid spam)
          if (newProspectsCreated === 0 && foundEligibleProspect === null) {
            console.log(`[Cron] Duplicate: ${searchProspect.full_name || searchProspect.first_name} already contacted by this automation`);
          }
          continue;
        }
        
        // If contacted by different automation, also skip (to avoid duplicate connection requests)
        const alreadyContacted = existingProspect.connectionSentAt || 
          existingProspect.status === 'CONNECTION_PENDING' ||
          existingProspect.status === 'CONNECTED';
        
        if (alreadyContacted) {
          if (newProspectsCreated === 0 && foundEligibleProspect === null) {
            console.log(`[Cron] Duplicate: ${searchProspect.full_name || searchProspect.first_name} already contacted by different automation`);
          }
          continue;
        }

        // Prospect exists but hasn't been contacted - link to automation if needed
        if (!existingProspect.connectionAutomationId || existingProspect.connectionAutomationId !== automation.id) {
          try {
            await prisma.prospect.update({
              where: { id: existingProspect.id },
              data: {
                connectionAutomationId: automation.id,
                linkedInAccountId: automation.linkedInAccountId, // Update account if different
              },
            });
          } catch (updateError: any) {
            console.log(`[Cron] Failed to update prospect automation link: ${updateError.message}`);
          }
        }

        // Use existing prospect if we haven't found one yet
        if (!foundEligibleProspect) {
          foundEligibleProspect = existingProspect;
        }
      } else {
        // Prospect doesn't exist - create new one
        try {
          const newProspect = await prisma.prospect.create({
            data: {
              tenantId: automation.tenantId,
              linkedInAccountId: automation.linkedInAccountId,
              connectionAutomationId: automation.id,
              linkedInUrl: prospectUrl,
              linkedInId: prospectId,
              firstName: searchProspect.first_name || searchProspect.firstName || '',
              lastName: searchProspect.last_name || searchProspect.lastName || '',
              fullName: searchProspect.full_name || searchProspect.fullName ||
                `${searchProspect.first_name || ''} ${searchProspect.last_name || ''}`.trim(),
              headline: searchProspect.headline || searchProspect.title,
              location: searchProspect.location || searchProspect.geo_location,
              company: searchProspect.company || searchProspect.company_name,
              position: searchProspect.position || searchProspect.title,
              avatarUrl: searchProspect.profile_picture_url || searchProspect.avatar_url,
              status: 'SCRAPED',
              source: 'AUTOMATION',
            },
          });
          
          console.log(`[Cron] Created new prospect: ${newProspect.fullName}`);
          newProspectsCreated++;
          
          // Return first new prospect found
          if (!foundEligibleProspect) {
            foundEligibleProspect = newProspect;
          }
        } catch (error: any) {
          // Handle unique constraint violation - prospect might have been created by another process
          if (error.code === 'P2002' || error.message?.includes('Unique constraint')) {
            // Try to find the prospect that was just created (race condition)
            const raceConditionProspect = await prisma.prospect.findFirst({
              where: {
                tenantId: automation.tenantId,
                linkedInUrl: prospectUrl,
              },
            });

            if (raceConditionProspect) {
              // Link to automation if found
              if (!raceConditionProspect.connectionAutomationId || raceConditionProspect.connectionAutomationId !== automation.id) {
                try {
                  await prisma.prospect.update({
                    where: { id: raceConditionProspect.id },
                    data: {
                      connectionAutomationId: automation.id,
                      linkedInAccountId: automation.linkedInAccountId,
                    },
                  });
                } catch (updateError: any) {
                  // Ignore update errors
                }
              }

              // Use the prospect found via race condition if we haven't found one yet
              if (!foundEligibleProspect && !raceConditionProspect.connectionSentAt) {
                foundEligibleProspect = raceConditionProspect;
              }
            }
          } else {
            // Other errors - log but continue
            console.log(`[Cron] Failed to create prospect: ${error.message}`);
          }
          continue;
        }
      }
    }

    // CRITICAL: Update pagination state (prefer cursor over offset for reliability)
    const nextCursor = (searchResult as any)?.cursor || null;
    const updateData: any = {};
    let newOffset: number | null = null;
    
    if (nextCursor) {
      // Use cursor-based pagination (more reliable, avoids duplicate results)
      updateData.searchCursor = nextCursor;
      updateData.searchOffset = 0; // Reset offset when using cursor
      console.log(`[Cron] Storing cursor for next search (cursor-based pagination): ${nextCursor.substring(0, 30)}...`);
    } else {
      // Fall back to offset-based pagination when cursor not available
      if (newProspectsCreated === 0 && !foundEligibleProspect) {
        // All prospects were duplicates/contacted - skip ahead by larger amount
        // This helps avoid overlapping results that LinkedIn might return
        const skipAmount = Math.max(searchResult.results.length * 3, 50); // Skip at least 50 or 3x batch size
        newOffset = currentOffset + skipAmount;
        console.log(`[Cron] All prospects from this batch were duplicates/contacted. Skipping ahead by ${skipAmount} to avoid overlapping results.`);
      } else {
        // Found new prospects or eligible ones - increment normally
        newOffset = currentOffset + searchResult.results.length;
      }
      updateData.searchOffset = newOffset;
      // Clear cursor if we're falling back to offset
      updateData.searchCursor = null;
      console.log(`[Cron] Updated search offset: ${currentOffset} → ${newOffset} (processed ${searchResult.results.length} results, created ${newProspectsCreated} new prospects)`);
    }

    await prisma.connectionAutomation.update({
      where: { id: automation.id },
      data: updateData,
    });

    if (foundEligibleProspect) {
      console.log(`[Cron] Returning eligible prospect: ${foundEligibleProspect.fullName}`);
      return foundEligibleProspect;
    }

    if (newProspectsCreated === 0 && newOffset !== null) {
      console.log(`[Cron] All prospects from this batch already contacted, offset incremented to ${newOffset} for next search (skipped ahead to avoid duplicates)`);
    } else if (newProspectsCreated === 0 && nextCursor) {
      console.log(`[Cron] All prospects from this batch already contacted, cursor updated for next search`);
    }
    
    return null;
  } catch (error: any) {
    console.error(`[Cron] Error searching LinkedIn:`, error.message);
    console.error(`[Cron] Error stack:`, error.stack);
    return null;
  }
}

/**
 * Process a single connection request (Step 4C + 4D)
 * 
 * 1. Wait 2-3 minutes (human-like delay)
 * 2. Send connection request via Unipile
 * 3. Handle response (update status)
 * 4. Like their recent posts
 */
async function processSingleConnectionRequest(
  automation: any,
  prospect: any
): Promise<{ success: boolean; error?: string }> {
  const linkedInAccount = automation.linkedInAccount;
  
  console.log(`[Cron] Processing connection request for: ${prospect.fullName || prospect.linkedInUrl}`);
  
  // CRITICAL: Check automation daily limit again right before sending to prevent race conditions
  // This ensures we don't exceed the limit even if multiple processes are running concurrently
  const automationDailyLimit = automation.requestsPerDay || 20;
  const automationSentToday = await getAutomationDailySentCount(automation.id);
  
  if (automationSentToday >= automationDailyLimit) {
    console.log(`[Cron] ⚠️ Automation ${automation.id} daily limit reached (${automationSentToday}/${automationDailyLimit}) right before sending. Aborting to prevent exceeding limit.`);
    return { success: false, error: `Daily limit reached (${automationSentToday}/${automationDailyLimit})` };
  }
  
  // Step 5: Wait 2-3 minutes (human-like delay)
  const humanDelay = getHumanLikeDelay();
  console.log(`[Cron] Waiting ${Math.round(humanDelay / 1000)}s (${Math.round(humanDelay / 60000)} min) before sending request...`);
  await delay(humanDelay);
  
  // Step 6: Call Unipile API to send connection request
  let connectionSent = false;
  try {
    const invitationMessage = automation.invitationMessage?.trim() || undefined;
    
    console.log(`[Cron] Sending invitation to ${prospect.fullName || prospect.linkedInUrl}${invitationMessage ? ' with message' : ''}`);
    
    // Send invitation via Unipile
    const invitationResult = await linkedinService.sendInvitation({
      tenantId: automation.tenantId,
      linkedinProfileId: prospect.linkedInId || prospect.linkedInUrl,
      message: invitationMessage,
    });
    
    // If sendInvitation returns successfully, the connection was sent
    // sendInvitation only returns if at least one format succeeded
    connectionSent = true;
    
    // Step 7: Success - Update status to CONNECTION_PENDING
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'CONNECTION_PENDING',
        connectionSentAt: new Date(),
        connectionAutomationId: automation.id, // Track which automation sent this connection
      },
    });
    
    // Increment connection counts
    await incrementConnectionCounts(automation.linkedInAccountId);
    
    // Update automation stats
    await automationService.updateAutomationStats(automation.id, {
      sentRequests: 1,
      pendingRequests: 1,
    });

    // Track daily stats for the SearchAutomation
    if (prospect.searchAutomationId) {
      await updateDailyStats(prospect.searchAutomationId, {
        connectionsSent: 1,
      });
    }
    
    console.log(`[Cron] ✅ Connection request sent successfully to ${prospect.fullName || prospect.linkedInUrl}`);
    
    // Step 8-10: Like their recent posts (increases acceptance rate)
    // This is a non-critical step - if it fails, we still consider the connection request successful
    try {
      console.log(`[Cron] Now engaging with their posts...`);
      
      const profileId = prospect.linkedInId || prospect.linkedInUrl;
      const likeResult = await postEngagementService.likeProspectPosts(
        linkedInAccount.unipileId,
        profileId,
        automation.linkedInAccountId
      );
      
      if (likeResult.postsLiked > 0) {
        console.log(`[Cron] ✅ Liked ${likeResult.postsLiked} posts for ${prospect.fullName || prospect.linkedInUrl}`);
      } else {
        console.log(`[Cron] No posts liked for ${prospect.fullName || prospect.linkedInUrl}: ${likeResult.error || 'No posts found'}`);
      }
    } catch (likeError: any) {
      // Post liking is non-critical - log but don't fail the entire operation
      console.warn(`[Cron] ⚠️ Failed to like posts (non-critical):`, likeError.message);
    }
    
    return { success: true };
  } catch (error: any) {
    // Check if already connected
    const isAlreadyConnected =
      error.detail?.includes('already connected') ||
      error.message?.includes('already connected') ||
      error.type === 'errors/already_connected';
    
    if (isAlreadyConnected) {
      console.log(`[Cron] ✅ Already connected with ${prospect.fullName || prospect.linkedInUrl}`);
      
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          status: 'CONNECTED',
          connectionAcceptedAt: new Date(),
          connectionSentAt: prospect.connectionSentAt || new Date(),
          connectionAutomationId: automation.id, // Track which automation processed this
        },
      });
      
      await automationService.updateAutomationStats(automation.id, {
        acceptedRequests: 1,
      });

      // Track daily stats - already connected counts as accepted
      if (prospect.searchAutomationId) {
        await updateDailyStats(prospect.searchAutomationId, {
          connectionsAccepted: 1,
        });
      }
      
      return { success: true };
    }
    
    // Check if connection was actually sent before marking as failed
    // This can happen if sendInvitation tries multiple formats and one succeeds but then an error occurs
    const errorMessage = error.message || error.detail || '';
    const errorDetail = error.response?.data?.detail || error.response?.data?.message || '';
    const errorText = `${errorMessage} ${errorDetail}`.toLowerCase();
    
    // Check for indicators that the connection might have been sent despite the error
    // These errors often occur AFTER the connection request was successfully processed
    const connectionLikelySent = 
      errorText.includes('rate limit') ||
      errorText.includes('too many requests') ||
      errorText.includes('429') ||
      errorText.includes('invitation_id') || // If we got an invitation_id, the request succeeded
      errorText.includes('request_id') || // If we got a request_id, the request succeeded
      (error.response?.status === 429) || // Rate limit error
      (error.response?.status >= 500 && error.response?.status < 600); // Server errors that might occur after processing
    
    // If connection was sent (either explicitly or likely), don't mark as failed
    if (connectionSent || connectionLikelySent) {
      console.log(`[Cron] ⚠️ Error occurred but connection was likely sent. Marking as CONNECTION_PENDING instead of failed.`);
      console.log(`[Cron] Error details:`, error.message || error.detail);
      
      // Update status to CONNECTION_PENDING (connection was sent)
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          status: 'CONNECTION_PENDING',
          connectionSentAt: new Date(),
          connectionAutomationId: automation.id,
          notes: prospect.notes 
            ? `${prospect.notes}\nNote: Connection sent but encountered error: ${error.message || error.detail} (${new Date().toISOString()})`
            : `Note: Connection sent but encountered error: ${error.message || error.detail} (${new Date().toISOString()})`,
        },
      });
      
      // Increment connection counts since connection was sent
      await incrementConnectionCounts(automation.linkedInAccountId);
      
      // Update automation stats
      await automationService.updateAutomationStats(automation.id, {
        sentRequests: 1,
        pendingRequests: 1,
      });

      // Track daily stats
      if (prospect.searchAutomationId) {
        await updateDailyStats(prospect.searchAutomationId, {
          connectionsSent: 1,
        });
      }
      
      return { success: true };
    }
    
    // Step 7: Failure - Update status to CONNECTION_REQUEST_FAILED
    // Only mark as failed if we're certain the connection was NOT sent
    console.error(`[Cron] ❌ Failed to send connection request:`, error.message || error.detail);
    
    // Extract error details for logging
    let errorDetails = errorMessage;
    
    // Include API error details if available
    if (error.response) {
      const status = error.response.status;
      const errorData = error.response.data;
      
      if (errorData?.detail) {
        errorDetails = `API ${status}: ${errorData.detail}`;
      } else if (errorData?.message) {
        errorDetails = `API ${status}: ${errorData.message}`;
      } else {
        errorDetails = `API ${status}: ${errorMessage}`;
      }
    } else if (error.type) {
      errorDetails = `${error.type}: ${errorMessage}`;
    }
    
    // Only mark as failed if it's a closed profile (open profiles can use free InMail)
    // Closed profiles will be automatically routed to PAID InMail by the cron job
    const shouldRouteToInmail = !prospect.isOpenProfile;
    
    // Store error details in notes field for debugging
    const errorNote = `Connection request failed: ${errorDetails} (${new Date().toISOString()})`;
    const updatedNotes = prospect.notes 
      ? `${prospect.notes}\n${errorNote}`
      : errorNote;
    
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'CONNECTION_REQUEST_FAILED',
        notes: updatedNotes,
      },
    });

    if (shouldRouteToInmail) {
      console.log(`[Cron] 📧 ${prospect.fullName} will be routed to PAID InMail (closed profile, connection failed)`);
    }

    // Track daily stats - connection failed
    if (prospect.searchAutomationId) {
      await updateDailyStats(prospect.searchAutomationId, {
        connectionsFailed: 1,
      });
    }
    
    return { success: false, error: error.message || error.detail };
  }
}

/**
 * Process one automation - finds ONE prospect and sends ONE request
 * Then triggers self-restart to process next person
 */
/**
 * Check how many connection requests this specific automation has sent TODAY
 */
async function getAutomationDailySentCount(automationId: string): Promise<number> {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);
  
  const count = await prisma.prospect.count({
    where: {
      connectionAutomationId: automationId,
      connectionSentAt: {
        gte: todayStart,
        lte: todayEnd,
      },
    },
  });
  
  return count;
}

async function processAutomation(automation: any): Promise<{ success: boolean; foundProspect: boolean }> {
  console.log(`[Cron] Processing automation ${automation.id}`);
  
  // Check if automation is within date range
  const now = new Date();
  if (now < automation.startDate || now > automation.endDate) {
    if (now > automation.endDate) {
      await automationService.updateAutomation(automation.id, automation.tenantId, {
        status: 'COMPLETED',
      });
      console.log(`[Cron] Automation ${automation.id} completed (end date reached)`);
    }
    return { success: false, foundProspect: false };
  }
  
  // Check automation-specific daily limit FIRST
  const automationDailyLimit = automation.requestsPerDay || 20;
  const automationSentToday = await getAutomationDailySentCount(automation.id);
  
  if (automationSentToday >= automationDailyLimit) {
    console.log(`[Cron] Automation ${automation.id} daily limit reached (${automationSentToday}/${automationDailyLimit}). Skipping until tomorrow.`);
    return { success: false, foundProspect: false };
  }
  
  console.log(`[Cron] Automation daily limit: ${automationSentToday}/${automationDailyLimit} sent today`);
  
  // A. Check global account limits (Step 4A)
  const limitCheck = await canSendMoreRequests(automation.linkedInAccountId);
  
  if (!limitCheck.canSend) {
    console.log(`[Cron] ${limitCheck.reason}`);
    return { success: false, foundProspect: false };
  }
  
  console.log(`[Cron] Account limits OK - Hourly: ${limitCheck.remainingHourly} remaining, Daily: ${limitCheck.remainingDaily} remaining, Weekly: ${limitCheck.remainingWeekly} remaining`);
  
  // B. Find ONE person in queue (Step 4B) - will search LinkedIn if queue is empty
  const prospect = await findProspectInQueue(automation.tenantId, automation.linkedInAccountId, automation);
  
  if (!prospect) {
    console.log(`[Cron] No prospects available for automation ${automation.id} (queue empty and no new LinkedIn results)`);
    return { success: false, foundProspect: false };
  }
  
  // C + D: Process the connection request (send + like posts)
  const result = await processSingleConnectionRequest(automation, prospect);
  
  // Return success status and whether we found a prospect
  // This allows the caller to distinguish between:
  // - No prospect found (should stop)
  // - Prospect found but request failed (should continue to next prospect)
  return { success: result.success, foundProspect: true };
}

/**
 * Trigger Step 5 sync after connection requests are sent
 * This updates the status of accepted connections
 */
async function triggerConnectionSync(automations: any[]): Promise<void> {
  console.log('[Step 5] 🔄 Triggering connection sync after automation processing...');
  
  // Get unique LinkedIn account IDs from automations
  const processedAccounts = new Set<string>();
  
  for (const automation of automations) {
    const accountId = automation.linkedInAccountId;
    const tenantId = automation.tenantId;
    
    // Skip if already processed this account
    if (processedAccounts.has(accountId)) continue;
    processedAccounts.add(accountId);
    
    try {
      console.log(`[Step 5] Syncing connections for account: ${automation.linkedInAccount?.profileName || accountId}`);
      const result = await connectionService.syncAcceptedConnections(tenantId, accountId);
      
      if (result.updatedProspects > 0) {
        console.log(`[Step 5] ✅ Updated ${result.updatedProspects} accepted connections`);
      } else {
        console.log(`[Step 5] ✅ No new accepted connections found`);
      }
    } catch (error: any) {
      console.error(`[Step 5] ❌ Sync failed for account ${accountId}:`, error.message);
    }
  }
}

/**
 * Main processing loop - processes one request at a time with self-restart
 * This implements the "self-calling" workflow from Step 4
 */
async function processConnectionAutomations(): Promise<void> {
  if (isProcessing) {
    console.log('[Cron] Already processing, skipping...');
    return;
  }
  
  // Check if automation should run (all days including Sunday for testing)
  // Note: isWeekday() now returns true for all days including Sunday
  if (!isWeekday()) {
    console.log('[Cron] Skipping connection automation');
    return;
  }
  
  isProcessing = true;
  console.log('[Cron] Starting connection automation processing...');
  
  try {
    // Get all running automations
    const automations = await prisma.connectionAutomation.findMany({
      where: { status: 'RUNNING' },
      include: {
        linkedInAccount: true,
        tenant: true,
      },
    });
    
    console.log(`[Cron] Found ${automations.length} running automations`);
    
    // Track if any requests were sent (for triggering sync)
    let requestsSentThisRun = 0;
    
    // Process automations one by one
    for (const automation of automations) {
      try {
        // Process ONE connection request
        const result = await processAutomation(automation);
        
        // Track if a request was successfully sent (for sync trigger)
        if (result.success) {
          requestsSentThisRun++;
          console.log(`[Cron] ✅ Request sent. Checking if we can process more...`);
        } else if (result.foundProspect) {
          // Request failed but we found a prospect - should continue to next prospect
          console.log(`[Cron] ⚠️ Request failed, but found prospect. Will try next prospect...`);
        }
        
        // Step 11: Self-restart - continue processing if:
        // 1. A request was successfully sent, OR
        // 2. We found a prospect but request failed (should try next prospect)
        // Only stop if: no prospect found, daily limit reached, or rate limits reached
        const shouldScheduleNext = result.success || (result.foundProspect && !result.success);
        
        if (shouldScheduleNext) {
          // Check if we can send more (limits not reached)
          const limitCheck = await canSendMoreRequests(automation.linkedInAccountId);
          const automationSentToday = await getAutomationDailySentCount(automation.id);
          const automationDailyLimit = automation.requestsPerDay || 20;
          
          if (limitCheck.canSend && automationSentToday < automationDailyLimit) {
            // Schedule self-restart after a short delay
            console.log(`[Cron] Scheduling next request...`);
            setTimeout(async () => {
              isProcessing = false;
              await processConnectionAutomations();
            }, 5000); // 5 second delay before processing next
            return; // Exit to let the timeout handle the next iteration
          } else {
            if (!limitCheck.canSend) {
              console.log(`[Cron] ${limitCheck.reason} - stopping for now`);
            } else if (automationSentToday >= automationDailyLimit) {
              console.log(`[Cron] Automation daily limit reached (${automationSentToday}/${automationDailyLimit}) - stopping for now`);
            }
            
            // Step 5: Trigger sync when limits are reached (end of batch)
            if (requestsSentThisRun > 0) {
              await triggerConnectionSync(automations);
            }
          }
        } else {
          // No prospect found - stop processing this automation
          console.log(`[Cron] No prospects available for automation ${automation.id}`);
        }
      } catch (error: any) {
        console.error(`[Cron] Error processing automation ${automation.id}:`, error.message);
        // Continue with next automation even if one fails
      }
    }
    
    // Step 5: Trigger sync at end of processing run if requests were sent
    if (requestsSentThisRun > 0) {
      await triggerConnectionSync(automations);
    }
    
    console.log('[Cron] Connection automation processing completed');
  } catch (error) {
    console.error('[Cron] Connection automation processing failed:', error);
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the connection automation cron job
 * 
 * Schedule: 9:00 AM, 12:30 PM, 3:58 PM (Mon-Sat)
 * 
 * Cron format: minute hour day-of-month month day-of-week
 * Mon-Sat = 1-6
 */
export function startConnectionAutomationCron() {
  // 9:00 AM (Mon-Sun - including Sunday for testing)
  cron.schedule('0 9 * * 0-6', async () => {
    console.log('[Cron] 9:00 AM trigger - Starting connection automation...');
    await processConnectionAutomations();
  });
  
  // 12:30 PM (Mon-Sun - including Sunday for testing)
  cron.schedule('30 12 * * 0-6', async () => {
    console.log('[Cron] 12:30 PM trigger - Starting connection automation...');
    await processConnectionAutomations();
  });
  
  // 3:58 PM (Mon-Sun - including Sunday for testing)
  cron.schedule('58 15 * * 0-6', async () => {
    console.log('[Cron] 3:58 PM trigger - Starting connection automation...');
    await processConnectionAutomations();
  });
  
  // Also run every 15 minutes for testing/catch-up (Mon-Sun - including Sunday)
  // This ensures prospects get processed even if exact times are missed
  cron.schedule('*/15 * * * 0-6', async () => {
    console.log('[Cron] Periodic check - Starting connection automation...');
    await processConnectionAutomations();
  });
  
  console.log('✅ Connection automation cron job started');
  console.log('   Schedule: 9:00 AM, 12:30 PM, 3:58 PM (Mon-Sun - including Sunday for testing)');
  console.log('   Also runs every 15 minutes (Mon-Sun) for catch-up');
}

/**
 * Manually trigger processing (for API endpoint or testing)
 */
export async function triggerConnectionAutomation(): Promise<{
  success: boolean;
  message: string;
}> {
  if (isProcessing) {
    return {
      success: false,
      message: 'Processing already in progress',
    };
  }
  
  await processConnectionAutomations();
  
  return {
    success: true,
    message: 'Connection automation triggered',
  };
}
