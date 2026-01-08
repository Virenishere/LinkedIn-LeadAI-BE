import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { automationService } from '../modules/automation/automation.service.js';
import { linkedinService } from '../modules/linkedin/linkedin.service.js';

/**
 * Cron Job: Process Connection Automations
 * Runs every 5 minutes to process running automations and send connection requests
 * 
 * NOTE: Currently set to 5 minutes for testing.
 * Change the cron schedule in the function below for production.
 */

export function startConnectionAutomationCron() {
  // Run every 5 minutes for faster processing (testing mode)
  // TODO: Change to every 15 minutes for production or hourly for production
  cron.schedule('*/5 * * * *', async () => {
    console.log('[Cron] Starting connection automation processing...');

    try {
      // Get all running automations
      // Note: All fields are included by default (no select clause), so invitationMessage will be included
      const automations = await prisma.connectionAutomation.findMany({
        where: {
          status: 'RUNNING',
        },
        include: {
          linkedInAccount: true,
          tenant: true,
        },
      });

      // Log automation details for debugging
      console.log(`[Cron] Found ${automations.length} running automations`);
      automations.forEach((auto: any) => {
        console.log(`[Cron] Automation ${auto.id}:`, {
          hasInvitationMessage: !!auto.invitationMessage,
          messageLength: auto.invitationMessage?.length || 0,
        });
      });

      console.log(`[Cron] Found ${automations.length} running automations`);

      for (const automation of automations) {
        try {
          // Check if automation is within date range
          const now = new Date();
          if (now < automation.startDate || now > automation.endDate) {
            if (now > automation.endDate) {
              // Automation has ended, mark as completed
              await automationService.updateAutomation(automation.id, automation.tenantId, {
                status: 'COMPLETED',
              });
              console.log(`[Cron] Automation ${automation.id} completed (end date reached)`);
            }
            continue;
          }

          // Check daily limit - get today's sent count
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const tomorrow = new Date(today);
          tomorrow.setDate(tomorrow.getDate() + 1);

          const dailyUsage = await prisma.dailyAccountUsage.findFirst({
            where: {
              linkedInAccountId: automation.linkedInAccountId,
              date: {
                gte: today,
                lt: tomorrow,
              },
            },
          });

          const sentToday = dailyUsage?.connectionsSent || 0;
          const remainingToday = Math.max(0, automation.requestsPerDay - sentToday);

          if (remainingToday <= 0) {
            console.log(
              `[Cron] Automation ${automation.id} has reached daily limit (${sentToday}/${automation.requestsPerDay})`
            );
            continue;
          }

          // Process automation - send invitations
          await processAutomation(automation, remainingToday);
        } catch (error: any) {
          console.error(`[Cron] Failed to process automation ${automation.id}:`, error);
        }
      }

      console.log('[Cron] Connection automation processing completed');
    } catch (error) {
      console.error('[Cron] Connection automation processing failed:', error);
    }
  });

  console.log('✅ Connection automation cron job started (runs every 5 minutes)');
}

async function processAutomation(automation: any, remainingToday: number) {
  console.log(`[Cron] Processing automation ${automation.id}, remaining today: ${remainingToday}`);
  
  // Log automation details including invitation message
  console.log(`[Cron] Automation details:`, {
    id: automation.id,
    tenantId: automation.tenantId,
    hasInvitationMessage: !!automation.invitationMessage,
    invitationMessageLength: automation.invitationMessage?.length || 0,
    invitationMessagePreview: automation.invitationMessage
      ? `${automation.invitationMessage.substring(0, 50)}...`
      : 'No message',
  });

  try {
    // Search for prospects based on automation filters
    const searchParams: any = {
      accountId: automation.linkedInAccount.unipileId,
      limit: Math.min(remainingToday * 2, 50), // Get more prospects than needed to account for already sent
    };

    if (automation.locations) {
      searchParams.location = automation.locations;
    }
    if (automation.industries) {
      searchParams.industry = automation.industries;
    }
    if (automation.keywords) {
      searchParams.keywords = automation.keywords;
    }
    if (automation.jobTitles) {
      searchParams.jobTitle = automation.jobTitles;
    }

    // Get all already-processed prospects for this tenant to exclude them
    // This includes all prospects with pending connections, connected, or any sent requests
    const processedProspects = await prisma.prospect.findMany({
      where: {
        tenantId: automation.tenantId,
        OR: [
          { status: 'CONNECTION_PENDING' },
          { status: 'CONNECTED' },
          { connectionSentAt: { not: null } },
          { connectionAcceptedAt: { not: null } },
        ],
      },
      select: {
        linkedInUrl: true,
        linkedInId: true,
      },
    });

    // Build comprehensive set of processed URLs and IDs
    const processedUrls = new Set<string>();
    const processedIds = new Set<string>();
    
    processedProspects.forEach((p) => {
      // Add all possible URL variations
      if (p.linkedInUrl) {
        const url = p.linkedInUrl.toLowerCase().trim();
        processedUrls.add(url);
        // Also add without protocol and www
        processedUrls.add(url.replace(/^https?:\/\//, '').replace(/^www\./, ''));
        // Extract profile ID from URL if present (e.g., linkedin.com/in/john-doe -> john-doe)
        const profileMatch = url.match(/linkedin\.com\/in\/([^\/\?]+)/);
        if (profileMatch) {
          processedIds.add(profileMatch[1]);
        }
      }
      if (p.linkedInId) {
        processedIds.add(p.linkedInId);
      }
    });

    console.log(
      `[Cron] Found ${processedProspects.length} already-processed prospects to exclude for automation ${automation.id}`,
    );

    // Validate that at least one valid filter is provided
    // Sales Navigator requires at least one valid filter (keywords, location URN, or industry URN)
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
      console.error(
        `[Cron] Automation ${automation.id} has no valid filters. ` +
        `Requires at least one of: keywords (non-empty), location (URN format), or industry (URN format). ` +
        `Skipping automation.`
      );
      // Optionally, you could pause/disable the automation here
      // await automationService.updateAutomation(automation.id, automation.tenantId, { status: 'PAUSED' });
      return;
    }

    // Search for prospects using Unipile API
    // Increase limit significantly to get more results since we'll filter out processed ones
    // Use a larger multiplier to ensure we get enough new prospects
    const searchLimit = Math.min(remainingToday * 10, 200); // Get 10x more to account for filtering
    
    // Try multiple searches with different offsets to get more diverse results
    // This helps when many results are already processed
    let allSearchResults: any[] = [];
    const maxSearchAttempts = 3; // Try up to 3 different offset positions
    const resultsPerPage = Math.min(searchLimit, 100); // Unipile typically limits to 100 per page
    
    for (let attempt = 0; attempt < maxSearchAttempts && allSearchResults.length < searchLimit; attempt++) {
      // Only pass valid filters to searchLeads
      const searchFilters: any = {
        tenantId: automation.tenantId,
        limit: resultsPerPage,
        offset: attempt * resultsPerPage, // Use offset to get different pages
      };
      
      if (hasKeywords) {
        searchFilters.keywords = automation.keywords.trim();
      }
      if (hasValidLocation) {
        searchFilters.location = automation.locations;
      }
      if (hasValidIndustry) {
        searchFilters.industry = automation.industries;
      }

      try {
        const searchResult = await linkedinService.searchLeads(searchFilters);
        
        if (searchResult && searchResult.results && searchResult.results.length > 0) {
          allSearchResults.push(...searchResult.results);
          console.log(
            `[Cron] Search attempt ${attempt + 1}: Found ${searchResult.results.length} results (total so far: ${allSearchResults.length})`
          );
          
          // If we got fewer results than requested, we've reached the end
          if (searchResult.results.length < resultsPerPage) {
            break;
          }
        } else {
          // No more results available
          break;
        }
      } catch (error: any) {
        console.error(`[Cron] Search attempt ${attempt + 1} failed:`, error.message);
        // Continue to next attempt
        break;
      }
    }
    
    // Shuffle results to get random users each time
    const shuffledResults = shuffleArray([...allSearchResults]);
    
    // Create a searchResult-like object for compatibility
    const searchResult = {
      success: true,
      results: shuffledResults,
      total: shuffledResults.length,
    };

    if (!searchResult || !searchResult.results || searchResult.results.length === 0) {
      console.log(`[Cron] No prospects found for automation ${automation.id}`);
      return;
    }

    console.log(`[Cron] Found ${searchResult.results.length} prospects from search for automation ${automation.id}`);

    // Filter out already-processed prospects BEFORE processing
    // This ensures we only get NEW users who haven't received connection requests yet
    const newProspects = searchResult.results.filter((prospect: any) => {
      const prospectUrl = prospect.public_profile_url || prospect.profile_url || prospect.linkedInUrl;
      const prospectId = prospect.linkedInId || prospect.member_urn || prospect.fsd_profile_id || prospect.profile_id;
      const publicId = prospect.public_id || prospect.invited_user_public_id;

      if (!prospectUrl) {
        return false; // Skip if no URL
      }

      const normalizedUrl = prospectUrl.toLowerCase().trim();
      const urlWithoutProtocol = normalizedUrl.replace(/^https?:\/\//, '').replace(/^www\./, '');
      
      // Extract profile ID from URL (e.g., linkedin.com/in/john-doe -> john-doe)
      const urlProfileId = normalizedUrl.match(/linkedin\.com\/in\/([^\/\?]+)/)?.[1];

      // Check if this prospect has already been processed using multiple matching strategies
      const isProcessed =
        processedUrls.has(normalizedUrl) ||
        processedUrls.has(urlWithoutProtocol) ||
        (prospectId && processedIds.has(prospectId)) ||
        (publicId && processedIds.has(publicId)) ||
        (urlProfileId && processedIds.has(urlProfileId));

      if (isProcessed) {
        console.log(
          `[Cron] 🚫 Filtering out already-processed prospect: ${prospect.first_name || ''} ${prospect.last_name || ''} (${prospectUrl})`,
        );
        return false;
      }

      return true; // This is a new prospect
    });

    const filteredCount = searchResult.results.length - newProspects.length;
    console.log(
      `[Cron] 📊 Filtering summary for automation ${automation.id}:`,
      {
        totalFromSearch: searchResult.results.length,
        alreadyProcessed: filteredCount,
        newProspects: newProspects.length,
        willProcess: Math.min(newProspects.length, remainingToday),
        remainingToday: remainingToday,
        processedUrlsCount: processedUrls.size,
        processedIdsCount: processedIds.size,
      },
    );

    if (newProspects.length === 0) {
      console.log(
        `[Cron] ⚠️ No new prospects found for automation ${automation.id} - all ${searchResult.results.length} search results were already processed. Consider adjusting search criteria or waiting for new prospects.`,
      );
      return;
    }

    // Process only new prospects
    let sentCount = 0;

    for (const prospect of newProspects) {
      if (sentCount >= remainingToday) {
        break;
      }

      // Get prospect data from search result
      const prospectUrl = prospect.public_profile_url || prospect.profile_url || prospect.linkedInUrl;
      const prospectId = prospect.linkedInId || prospect.member_urn || prospect.fsd_profile_id;

      if (!prospectUrl) {
        console.log(`[Cron] Skipping prospect - no LinkedIn URL found`);
        continue;
      }

      // Check if prospect exists in database (might exist but not processed yet)
      let existingProspect = await prisma.prospect.findUnique({
        where: {
          tenantId_linkedInUrl: {
            tenantId: automation.tenantId,
            linkedInUrl: prospectUrl,
          },
        },
      });

      // Also check by linkedInId if we have one
      if (!existingProspect && prospectId) {
        existingProspect = await prisma.prospect.findFirst({
          where: {
            tenantId: automation.tenantId,
            linkedInId: prospectId,
          },
        });
      }

      // Double-check: Skip if somehow this prospect was processed (shouldn't happen after filtering, but safety check)
      if (
        existingProspect &&
        (existingProspect.status === 'CONNECTION_PENDING' ||
          existingProspect.status === 'CONNECTED' ||
          existingProspect.connectionSentAt ||
          existingProspect.connectionAcceptedAt)
      ) {
        console.log(
          `[Cron] ⚠️ Skipping prospect ${existingProspect.fullName || existingProspect.linkedInUrl} - already processed (status: ${existingProspect.status}) - this should have been filtered earlier`,
        );
        continue;
      }

      // Store prospect if not exists, or use existing one
      let prospectRecord = existingProspect;
      if (!prospectRecord) {
        try {
          prospectRecord = await prisma.prospect.create({
            data: {
              tenantId: automation.tenantId,
              linkedInAccountId: automation.linkedInAccountId,
              linkedInUrl: prospectUrl,
              linkedInId: prospectId,
              firstName: prospect.first_name || prospect.firstName || '',
              lastName: prospect.last_name || prospect.lastName || '',
              fullName:
                prospect.full_name ||
                prospect.fullName ||
                `${prospect.first_name || ''} ${prospect.last_name || ''}`.trim(),
              headline: prospect.headline || prospect.title,
              location: prospect.location || prospect.geo_location,
              company: prospect.company || prospect.company_name,
              position: prospect.position || prospect.title,
              avatarUrl: prospect.profile_picture_url || prospect.avatar_url,
              status: 'SCRAPED',
              source: 'AUTOMATION',
            },
          });
        } catch (createError: any) {
          // Handle unique constraint violation (race condition or duplicate)
          if (createError.code === 'P2002' && createError.meta?.target?.includes('linkedInUrl')) {
            console.log(
              `[Cron] Prospect with URL ${prospectUrl} already exists, fetching existing record`,
            );
            // Fetch the existing prospect
            prospectRecord = await prisma.prospect.findUnique({
              where: {
                tenantId_linkedInUrl: {
                  tenantId: automation.tenantId,
                  linkedInUrl: prospectUrl,
                },
              },
            });

            // If still not found, try to find by other criteria
            if (!prospectRecord && prospectId) {
              prospectRecord = await prisma.prospect.findFirst({
                where: {
                  tenantId: automation.tenantId,
                  linkedInId: prospectId,
                },
              });
            }

            // If we still can't find it, skip this prospect
            if (!prospectRecord) {
              console.log(`[Cron] Could not find prospect after unique constraint error, skipping`);
              continue;
            }
          } else {
            // Re-throw other errors
            throw createError;
          }
        }
      }

      // Send invitation via Unipile API
      try {
        const invitationMessage = automation.invitationMessage?.trim() || undefined;
        
        // Explicit logging to verify message is being passed
        console.log(`[Cron] Preparing to send invitation:`, {
          prospectName: prospectRecord.fullName || prospectRecord.linkedInUrl,
          hasMessage: !!invitationMessage,
          messageLength: invitationMessage?.length || 0,
          messagePreview: invitationMessage
            ? `"${invitationMessage.substring(0, 100)}${invitationMessage.length > 100 ? '...' : ''}"`
            : 'No message',
          automationId: automation.id,
        });
        
        if (invitationMessage) {
          console.log(
            `[Cron] ✅ Sending invitation WITH MESSAGE (${invitationMessage.length} chars) to ${prospectRecord.fullName || prospectRecord.linkedInUrl}`,
          );
        } else {
          console.log(
            `[Cron] ⚠️ Sending invitation WITHOUT MESSAGE to ${prospectRecord.fullName || prospectRecord.linkedInUrl}`,
          );
          console.log(
            `[Cron] ⚠️ Automation ${automation.id} has no invitationMessage set. Please add an invitation message to the automation.`,
          );
        }

        // Send invitation with message
        await linkedinService.sendInvitation({
          tenantId: automation.tenantId,
          linkedinProfileId: prospectRecord.linkedInId || prospectRecord.linkedInUrl,
          message: invitationMessage, // ✅ Message is being passed here
        });
        
        console.log(
          `[Cron] ✅ Invitation sent successfully to ${prospectRecord.fullName || prospectRecord.linkedInUrl}${invitationMessage ? ' with message' : ' without message'}`,
        );

        // Update prospect status
        await prisma.prospect.update({
          where: { id: prospectRecord.id },
          data: {
            status: 'CONNECTION_PENDING',
            connectionSentAt: new Date(),
          },
        });

        // Update daily usage
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        await prisma.dailyAccountUsage.upsert({
          where: {
            linkedInAccountId_date: {
              linkedInAccountId: automation.linkedInAccountId,
              date: today,
            },
          },
          update: {
            connectionsSent: { increment: 1 },
          },
          create: {
            linkedInAccountId: automation.linkedInAccountId,
            date: today,
            connectionsSent: 1,
          },
        });

        // Update automation stats
        await automationService.updateAutomationStats(automation.id, {
          sentRequests: 1,
          pendingRequests: 1,
        });

        sentCount++;
        console.log(`[Cron] Sent invitation to ${prospectRecord.fullName || prospectRecord.linkedInUrl}`);

        // Add delay between invitations to avoid rate limits
        await delay(3000 + Math.random() * 2000);
      } catch (inviteError: any) {
        // Check if the error is "already connected" - this is actually a success case
        const isAlreadyConnected =
          inviteError.detail?.includes('already connected') ||
          inviteError.detail?.includes('Already connected') ||
          inviteError.message?.includes('already connected') ||
          inviteError.type === 'errors/already_connected' ||
          (inviteError.status === 422 && inviteError.type === 'errors/already_connected');

        if (isAlreadyConnected) {
          console.log(
            `[Cron] ✅ Prospect ${prospectRecord.fullName || prospectRecord.linkedInUrl} is already connected`,
          );

          // Update prospect status to CONNECTED
          try {
            await prisma.prospect.update({
              where: { id: prospectRecord.id },
              data: {
                status: 'CONNECTED',
                connectionAcceptedAt: new Date(),
                // Set connectionSentAt if not already set (they might have been connected before)
                connectionSentAt: prospectRecord.connectionSentAt || new Date(),
              },
            });

            // Update automation stats - count as accepted connection
            await automationService.updateAutomationStats(automation.id, {
              acceptedRequests: 1,
            });

            console.log(
              `[Cron] Updated prospect ${prospectRecord.fullName || prospectRecord.linkedInUrl} to CONNECTED status`,
            );
          } catch (updateError: any) {
            console.error(
              `[Cron] Failed to update prospect status to CONNECTED:`,
              updateError.message,
            );
          }
        } else {
          // For other errors, just log and continue
          console.error(
            `[Cron] Failed to send invitation to ${prospect.linkedInUrl}:`,
            inviteError.message || inviteError.detail || inviteError,
          );
        }
        // Continue with next prospect
      }
    }

    console.log(`[Cron] Automation ${automation.id}: Sent ${sentCount} invitations`);
  } catch (error: any) {
    console.error(`[Cron] Error processing automation ${automation.id}:`, error);
    throw error;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Shuffle array to randomize order (Fisher-Yates algorithm)
 * This ensures we get different users each time we search
 */
function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}
