import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { automationService } from '../modules/automation/automation.service.js';
import { linkedinService } from '../modules/linkedin/linkedin.service.js';

/**
 * Cron Job: Process Connection Automations
 * Runs every hour to process running automations and send connection requests
 */

export function startConnectionAutomationCron() {
  // Run every 15 minutes for faster processing
  cron.schedule('*/15 * * * *', async () => {
    console.log('[Cron] Starting connection automation processing...');

    try {
      // Get all running automations
      const automations = await prisma.connectionAutomation.findMany({
        where: {
          status: 'RUNNING',
        },
        include: {
          linkedInAccount: true,
          tenant: true,
        },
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

  console.log('✅ Connection automation cron job started (runs every 15 minutes)');
}

async function processAutomation(automation: any, remainingToday: number) {
  console.log(`[Cron] Processing automation ${automation.id}, remaining today: ${remainingToday}`);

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

    // Search for prospects using Unipile API
    const searchResult = await linkedinService.searchLeads({
      tenantId: automation.tenantId,
      keywords: automation.keywords || undefined,
      location: automation.locations || undefined,
      industry: automation.industries || undefined,
      limit: Math.min(remainingToday * 2, 50),
      offset: 0,
    });

    if (!searchResult || !searchResult.results || searchResult.results.length === 0) {
      console.log(`[Cron] No prospects found for automation ${automation.id}`);
      return;
    }

    console.log(`[Cron] Found ${searchResult.results.length} prospects for automation ${automation.id}`);

    // Filter out prospects that already have connection requests sent
    let sentCount = 0;

    for (const prospect of searchResult.results) {
      if (sentCount >= remainingToday) {
        break;
      }

      // Check if prospect exists and if connection already sent
      const existingProspect = await prisma.prospect.findFirst({
        where: {
          tenantId: automation.tenantId,
          OR: [
            { linkedInId: prospect.linkedInId },
            { linkedInUrl: prospect.linkedInUrl },
          ],
        },
      });

      // Skip if connection already sent
      if (
        existingProspect &&
        (existingProspect.status === 'CONNECTION_PENDING' ||
          existingProspect.status === 'CONNECTED' ||
          existingProspect.connectionSentAt)
      ) {
        continue;
      }

      // Store prospect if not exists
      let prospectRecord = existingProspect;
      if (!prospectRecord) {
        // Get prospect data from search result
        const prospectUrl = prospect.public_profile_url || prospect.profile_url || prospect.linkedInUrl;
        const prospectId = prospect.linkedInId || prospect.member_urn || prospect.fsd_profile_id;
        
        prospectRecord = await prisma.prospect.create({
          data: {
            tenantId: automation.tenantId,
            linkedInAccountId: automation.linkedInAccountId,
            linkedInUrl: prospectUrl,
            linkedInId: prospectId,
            firstName: prospect.first_name || prospect.firstName || '',
            lastName: prospect.last_name || prospect.lastName || '',
            fullName: prospect.full_name || prospect.fullName || `${prospect.first_name || ''} ${prospect.last_name || ''}`.trim(),
            headline: prospect.headline || prospect.title,
            location: prospect.location || prospect.geo_location,
            company: prospect.company || prospect.company_name,
            position: prospect.position || prospect.title,
            avatarUrl: prospect.profile_picture_url || prospect.avatar_url,
            status: 'SCRAPED',
            source: 'AUTOMATION',
          },
        });
      }

      // Send invitation via Unipile API
      try {
        await linkedinService.sendInvitation({
          tenantId: automation.tenantId,
          linkedinProfileId: prospectRecord.linkedInId || prospectRecord.linkedInUrl,
        });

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
        console.error(`[Cron] Failed to send invitation to ${prospect.linkedInUrl}:`, inviteError);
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
