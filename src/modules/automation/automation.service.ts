import { prisma } from '../../db/prisma/client.js';
import { connectionQueue } from '../../queues/connection.queue.js';
import type { AutomationStatus } from '../../types/prisma.js';
import { linkedinService } from '../linkedin/linkedin.service.js';
import { triggerConnectionAutomation } from '../../crons/process-connection-automations.js';

interface CreateAutomationData {
  tenantId: string;
  linkedInAccountId: string;
  startDate: Date;
  endDate: Date;
  requestsPerDay: number;
  locations?: string;
  industries?: string;
  keywords?: string;
  jobTitles?: string;
}

interface UpdateAutomationData {
  status?: AutomationStatus;
  requestsPerDay?: number;
  startDate?: Date;
  endDate?: Date;
  locations?: string;
  industries?: string;
  keywords?: string;
  jobTitles?: string;
}

class AutomationService {
  /**
   * Create a new connection automation
   */
  async createAutomation(data: CreateAutomationData) {
    // Check if Prisma client has the connectionAutomation model
    if (!prisma.connectionAutomation) {
      console.error('Prisma client missing connectionAutomation model');
      console.error('Available models:', Object.keys(prisma).filter(key => !key.startsWith('$') && !key.startsWith('_')));
      throw new Error(
        'ConnectionAutomation model not found in Prisma client. Please run: npm run prisma:generate and npm run prisma:migrate'
      );
    }

    console.log('Creating automation with data:', {
      tenantId: data.tenantId,
      linkedInAccountId: data.linkedInAccountId,
      startDate: data.startDate,
      endDate: data.endDate,
      requestsPerDay: data.requestsPerDay,
    });

    // Verify LinkedIn account belongs to tenant
    const account = await prisma.linkedInAccount.findFirst({
      where: {
        id: data.linkedInAccountId,
        tenantId: data.tenantId,
      },
    });

    if (!account) {
      console.error('LinkedIn account not found:', {
        linkedInAccountId: data.linkedInAccountId,
        tenantId: data.tenantId,
      });
      throw new Error('LinkedIn account not found or does not belong to tenant');
    }

    console.log('LinkedIn account found:', account.id, account.profileName);

    // Check weekly connection limit before creating automation
    const { getWeeklyLimit, getWeeklyConnectionsSent } = await import('../../crons/process-connection-automations.js');
    const weeklyLimit = await getWeeklyLimit(data.linkedInAccountId);
    const weeklySent = await getWeeklyConnectionsSent(data.linkedInAccountId);
    const remainingWeekly = Math.max(0, weeklyLimit - weeklySent);

    if (remainingWeekly <= 0) {
      throw new Error(
        `Cannot create automation: Weekly connection limit reached (${weeklySent}/${weeklyLimit}). ` +
        `LinkedIn allows connecting with only a certain number of people weekly. Please wait until next week.`
      );
    }

    console.log(`Weekly limit check: ${weeklySent}/${weeklyLimit} sent, ${remainingWeekly} remaining`);

    // Validate dates
    if (data.startDate >= data.endDate) {
      throw new Error('End date must be after start date');
    }

    // Allow start date to be today or in the future (remove the past check for now)
    // if (data.startDate < new Date()) {
    //   throw new Error('Start date cannot be in the past');
    // }

    // Validate requests per day (max 30 for LinkedIn - safe daily limit)
    if (data.requestsPerDay < 1 || data.requestsPerDay > 30) {
      throw new Error('Requests per day must be between 1 and 30');
    }

    // Calculate total requests based on date range and requests per day
    const daysDiff = Math.ceil(
      (data.endDate.getTime() - data.startDate.getTime()) / (1000 * 60 * 60 * 24)
    );
    const totalRequests = daysDiff * data.requestsPerDay;

    console.log('Attempting to create automation in database...');
    const automation = await prisma.connectionAutomation.create({
      data: {
        tenantId: data.tenantId,
        linkedInAccountId: data.linkedInAccountId,
        startDate: data.startDate,
        endDate: data.endDate,
        requestsPerDay: data.requestsPerDay,
        totalRequests: totalRequests,
        locations: data.locations,
        industries: data.industries,
        keywords: data.keywords,
        jobTitles: data.jobTitles,
        status: 'RUNNING',
      },
      include: {
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            avatarUrl: true,
          },
        },
      },
    });

    console.log('Automation created successfully with ID:', automation.id);

    // Immediately process automation to send at least one invitation
    // This runs in background so it doesn't block the response
    this.processAutomationImmediately(automation.id).catch((error) => {
      console.error('[createAutomation] Error processing automation immediately:', error);
    });

    return automation;
  }

  /**
   * Process automation immediately to send at least one invitation
   * This is called right after automation creation
   */
  private async processAutomationImmediately(automationId: string) {
    console.log(`[processAutomationImmediately] Processing automation ${automationId} immediately...`);

    try {
      const automation = await prisma.connectionAutomation.findUnique({
        where: { id: automationId },
        include: {
          linkedInAccount: true,
          tenant: true,
        },
      });

      if (!automation || automation.status !== 'RUNNING') {
        console.log(`[processAutomationImmediately] Automation ${automationId} not found or not running`);
        return;
      }

      // Check if automation is within date range
      const now = new Date();
      if (now < automation.startDate || now > automation.endDate) {
        console.log(`[processAutomationImmediately] Automation ${automationId} is outside date range`);
        return;
      }

      // Check automation-specific daily limit - count how many THIS automation sent today
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayEnd = new Date();
      todayEnd.setHours(23, 59, 59, 999);

      const automationSentToday = await prisma.prospect.count({
        where: {
          connectionAutomationId: automationId,
          connectionSentAt: {
            gte: today,
            lte: todayEnd,
          },
        },
      });

      const remainingToday = Math.max(0, automation.requestsPerDay - automationSentToday);

      if (remainingToday <= 0) {
        console.log(
          `[processAutomationImmediately] Automation ${automationId} has reached daily limit (${automationSentToday}/${automation.requestsPerDay})`
        );
        return;
      }
      
      console.log(`[processAutomationImmediately] Automation daily progress: ${automationSentToday}/${automation.requestsPerDay}`);

      // Send up to 5 invitations immediately (or remaining daily limit, whichever is lower)
      // This gives the automation a head start before the cron job takes over
      const invitationsToSend = Math.min(5, remainingToday);
      console.log(`[processAutomationImmediately] Sending up to ${invitationsToSend} invitation(s) immediately...`);

      // Validate that at least one valid filter is provided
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
          `[processAutomationImmediately] Automation ${automationId} has no valid filters. ` +
          `Requires at least one of: keywords (non-empty), location (URN format), or industry (URN format). ` +
          `Skipping automation.`
        );
        return;
      }

      // Search for prospects - only pass valid filters
      // Get 3x the invitations needed to account for already sent/connected prospects
      const searchFilters: any = {
        tenantId: automation.tenantId,
        limit: Math.max(15, invitationsToSend * 3), // Get at least 15 prospects for better pool
        offset: 0,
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

      const searchResult = await linkedinService.searchLeads(searchFilters);

      if (!searchResult || !searchResult.results || searchResult.results.length === 0) {
        console.log(`[processAutomationImmediately] No prospects found for automation ${automationId}`);
        return;
      }

      console.log(`[processAutomationImmediately] Found ${searchResult.results.length} prospects`);

      // First pass: Save ALL prospects to database so cron job has a pool to work with
      const prospectsToProcess: any[] = [];
      let savedCount = 0;

      for (const prospect of searchResult.results) {
        // Check if prospect exists and if connection already sent
        const existingProspect = await prisma.prospect.findFirst({
          where: {
            tenantId: automation.tenantId,
            OR: [
              { linkedInId: prospect.linkedInId || prospect.member_urn || prospect.fsd_profile_id },
              { linkedInUrl: prospect.public_profile_url || prospect.profile_url },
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
          console.log(`[processAutomationImmediately] Skipping ${existingProspect.fullName} - already sent`);
          continue;
        }

        // Store prospect if not exists (save to database for future cron processing)
        let prospectRecord = existingProspect;
        if (!prospectRecord) {
          const prospectUrl = prospect.public_profile_url || prospect.profile_url;
          const prospectId = prospect.linkedInId || prospect.member_urn || prospect.fsd_profile_id;

          prospectRecord = await prisma.prospect.create({
            data: {
              tenantId: automation.tenantId,
              linkedInAccountId: automation.linkedInAccountId,
              connectionAutomationId: automation.id, // Link to automation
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
          savedCount++;
        } else if (!prospectRecord.connectionAutomationId) {
          // Link existing prospect to this automation if not already linked
          prospectRecord = await prisma.prospect.update({
            where: { id: prospectRecord.id },
            data: {
              connectionAutomationId: automation.id,
            },
          });
        }

        prospectsToProcess.push(prospectRecord);
      }

      console.log(`[processAutomationImmediately] Saved ${savedCount} new prospects to database. Total eligible: ${prospectsToProcess.length}`);

      // Second pass: Send invitations to up to invitationsToSend prospects
      let sentCount = 0;

      for (const prospectRecord of prospectsToProcess) {
        if (sentCount >= invitationsToSend) {
          break;
        }

        // CRITICAL: Check automation daily limit again right before sending each invitation
        // This prevents race conditions where multiple processes might send simultaneously
        const currentSentToday = await prisma.prospect.count({
          where: {
            connectionAutomationId: automation.id,
            connectionSentAt: {
              gte: today,
              lte: todayEnd,
            },
          },
        });

        if (currentSentToday >= automation.requestsPerDay) {
          console.log(
            `[processAutomationImmediately] ⚠️ Automation ${automation.id} daily limit reached (${currentSentToday}/${automation.requestsPerDay}) before sending. Stopping to prevent exceeding limit.`
          );
          break;
        }

        // Send invitation via Unipile API
        try {
          console.log(
            `[processAutomationImmediately] Sending invitation to ${prospectRecord.fullName || prospectRecord.linkedInUrl}...`
          );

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
              connectionAutomationId: automation.id, // Track which automation sent this connection
            },
          });

          // Update daily usage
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
          await this.updateAutomationStats(automation.id, {
            sentRequests: 1,
            pendingRequests: 1,
          });

          sentCount++;
          console.log(
            `[processAutomationImmediately] ✅ Successfully sent invitation to ${prospectRecord.fullName || prospectRecord.linkedInUrl}`
          );

          // Small delay before next invitation
          if (sentCount < invitationsToSend) {
            await new Promise((resolve) => setTimeout(resolve, 3000));
          }
        } catch (inviteError: any) {
          console.error(
            `[processAutomationImmediately] ❌ Failed to send invitation to ${prospectRecord.linkedInUrl}:`,
            inviteError.message
          );
          // Continue with next prospect
        }
      }

      console.log(
        `[processAutomationImmediately] ✅ Completed: Sent ${sentCount} invitation(s) for automation ${automationId}`
      );

      // Schedule the cron job to continue processing after a delay
      // This ensures the automation continues sending more requests
      if (sentCount > 0 && remainingToday > sentCount) {
        console.log(`[processAutomationImmediately] Scheduling cron job to continue processing in 3 minutes...`);
        setTimeout(async () => {
          try {
            await triggerConnectionAutomation();
            console.log(`[processAutomationImmediately] ✅ Cron job triggered to continue processing`);
          } catch (triggerError) {
            console.error(`[processAutomationImmediately] ❌ Failed to trigger cron job:`, triggerError);
          }
        }, 180000); // 3 minutes delay before continuing
      }
    } catch (error: any) {
      console.error(`[processAutomationImmediately] ❌ Error processing automation ${automationId}:`, error);
    }
  }

  /**
   * Get all automations for a tenant
   */
  async getAutomations(tenantId: string, status?: AutomationStatus) {
    const where: any = { tenantId };
    if (status) {
      where.status = status;
    }

    const automations = await prisma.connectionAutomation.findMany({
      where,
      include: {
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            avatarUrl: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return automations;
  }

  /**
   * Get a single automation by ID
   */
  async getAutomationById(automationId: string, tenantId: string) {
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
      include: {
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            avatarUrl: true,
          },
        },
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    return automation;
  }

  /**
   * Update an automation
   */
  async updateAutomation(
    automationId: string,
    tenantId: string,
    data: UpdateAutomationData
  ) {
    // Verify automation belongs to tenant
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    // Validate dates if provided
    if (data.startDate && data.endDate && data.startDate >= data.endDate) {
      throw new Error('End date must be after start date');
    }

    if (data.requestsPerDay && (data.requestsPerDay < 1 || data.requestsPerDay > 30)) {
      throw new Error('Requests per day must be between 1 and 30');
    }

    const updateData: any = { ...data };
    if (data.status === 'STOPPED' && automation.status !== 'STOPPED') {
      updateData.stoppedAt = new Date();
    }

    const updated = await prisma.connectionAutomation.update({
      where: { id: automationId },
      data: updateData,
      include: {
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            avatarUrl: true,
          },
        },
      },
    });

    return updated;
  }

  /**
   * Stop an automation
   */
  async stopAutomation(automationId: string, tenantId: string) {
    return this.updateAutomation(automationId, tenantId, {
      status: 'STOPPED',
    });
  }

  /**
   * Delete an automation
   */
  async deleteAutomation(automationId: string, tenantId: string) {
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    await prisma.connectionAutomation.delete({
      where: { id: automationId },
    });

    return { success: true };
  }

  /**
   * Get automation statistics for a tenant
   */
  async getAutomationStats(tenantId: string) {
    const automations = await prisma.connectionAutomation.findMany({
      where: { tenantId },
      select: {
        status: true,
        totalRequests: true,
        sentRequests: true,
        acceptedRequests: true,
      },
    });

    const stats = {
      totalAutomations: automations.length,
      activeAutomations: automations.filter((a) => a.status === 'RUNNING').length,
      totalSent: automations.reduce((sum, a) => sum + a.sentRequests, 0),
      totalAccepted: automations.reduce((sum, a) => sum + a.acceptedRequests, 0),
      averageAcceptanceRate: 0,
    };

    if (stats.totalSent > 0) {
      stats.averageAcceptanceRate = Math.round(
        (stats.totalAccepted / stats.totalSent) * 100
      );
    }

    return stats;
  }

  /**
   * Update automation statistics (called by worker)
   */
  async updateAutomationStats(
    automationId: string,
    stats: {
      sentRequests?: number;
      acceptedRequests?: number;
      pendingRequests?: number;
    }
  ) {
    const updateData: any = {};
    if (stats.sentRequests !== undefined) {
      updateData.sentRequests = { increment: stats.sentRequests };
    }
    if (stats.acceptedRequests !== undefined) {
      updateData.acceptedRequests = { increment: stats.acceptedRequests };
    }
    if (stats.pendingRequests !== undefined) {
      updateData.pendingRequests = { increment: stats.pendingRequests };
    }

    await prisma.connectionAutomation.update({
      where: { id: automationId },
      data: updateData,
    });
  }

  /**
   * Manually trigger automation processing
   * This can be called via API to test or manually trigger sending
   * Uses the new Step 4 cron trigger with proper delays and post liking
   */
  async triggerAutomation(automationId: string, tenantId: string) {
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
      include: {
        linkedInAccount: true,
        tenant: true,
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    if (automation.status !== 'RUNNING') {
      throw new Error('Automation is not running');
    }

    // Trigger the new Step 4 connection automation cron
    // This includes proper 2-3 minute delays, hourly/daily limits, and post liking
    const result = await triggerConnectionAutomation();
    
    console.log(`[triggerAutomation] Trigger result:`, result);

    // Return updated automation
    return this.getAutomationById(automationId, tenantId);
  }
}

export const automationService = new AutomationService();
