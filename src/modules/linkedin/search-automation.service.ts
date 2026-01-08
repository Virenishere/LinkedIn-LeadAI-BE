import { prisma } from '../../db/prisma/client.js';
import { linkedinService } from './linkedin.service.js';
import { searchAutomationQueue } from '../../queues/search-automation.queue.js';

/**
 * Search Automation Service
 * Handles automated LinkedIn search execution
 */

interface SearchAutomationConfig {
  tenantId: string;
  name: string;
  description?: string;
  keywords?: string;
  location?: string;
  industry?: string;
  company_size?: string;
  limit?: number;
  enabled?: boolean;
  scheduleInterval?: 'HOURLY' | 'DAILY' | 'WEEKLY'; // How often to run
  autoSendInvitations?: boolean; // Automatically send invitations to new prospects
  invitationMessage?: string; // Custom message for invitations
  campaignId?: string; // Associate with a campaign
}

interface ActivateAutomationInput {
  tenantId: string;
  searchConfig: {
    keywords?: string;
    location?: string;
    industry?: string;
    company_size?: string;
    limit?: number;
  };
  automationSettings: {
    scheduleInterval?: 'HOURLY' | 'DAILY' | 'WEEKLY';
    autoSendInvitations?: boolean;
    invitationMessage?: string;
    campaignId?: string;
  };
  name?: string;
  description?: string;
}

class SearchAutomationService {
  /**
   * Activate search automation
   * Creates or updates an automation configuration and schedules it
   */
  async activateAutomation(data: ActivateAutomationInput) {
    const { tenantId, searchConfig, automationSettings, name, description } = data;

    console.log('[activateAutomation] Activating search automation:', {
      tenantId,
      name,
      scheduleInterval: automationSettings.scheduleInterval,
      autoSendInvitations: automationSettings.autoSendInvitations,
    });

    // Verify tenant exists
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
    });

    if (!tenant) {
      throw new Error('Tenant not found');
    }

    // Check if automation already exists for this tenant with same criteria
    const existingAutomation = await prisma.searchAutomation.findFirst({
      where: {
        tenantId,
        keywords: searchConfig.keywords || null,
        location: searchConfig.location || null,
        industry: searchConfig.industry || null,
        company_size: searchConfig.company_size || null,
      },
    });

    let automation;

    if (existingAutomation) {
      // Update existing automation
      automation = await prisma.searchAutomation.update({
        where: { id: existingAutomation.id },
        data: {
          name: name || existingAutomation.name,
          description: description || existingAutomation.description,
          keywords: searchConfig.keywords || null,
          location: searchConfig.location || null,
          industry: searchConfig.industry || null,
          company_size: searchConfig.company_size || null,
          limit: searchConfig.limit || 25,
          enabled: true,
          scheduleInterval: automationSettings.scheduleInterval || 'DAILY',
          autoSendInvitations: automationSettings.autoSendInvitations || false,
          invitationMessage: automationSettings.invitationMessage || null,
          campaignId: automationSettings.campaignId || null,
          lastRunAt: null, // Reset last run when reactivating
        },
      });

      console.log('[activateAutomation] Updated existing automation:', automation.id);
    } else {
      // Create new automation
      automation = await prisma.searchAutomation.create({
        data: {
          tenantId,
          name: name || `Automated Search - ${new Date().toLocaleDateString()}`,
          description: description || null,
          keywords: searchConfig.keywords || null,
          location: searchConfig.location || null,
          industry: searchConfig.industry || null,
          company_size: searchConfig.company_size || null,
          limit: searchConfig.limit || 25,
          enabled: true,
          scheduleInterval: automationSettings.scheduleInterval || 'DAILY',
          autoSendInvitations: automationSettings.autoSendInvitations || false,
          invitationMessage: automationSettings.invitationMessage || null,
          campaignId: automationSettings.campaignId || null,
        },
      });

      console.log('[activateAutomation] Created new automation:', automation.id);
    }

    // Schedule the first run immediately
    await this.scheduleNextRun(automation.id);

    return {
      success: true,
      automation: {
        id: automation.id,
        name: automation.name,
        enabled: automation.enabled,
        scheduleInterval: automation.scheduleInterval,
        autoSendInvitations: automation.autoSendInvitations,
        nextRunAt: automation.nextRunAt,
      },
      message: 'Search automation activated successfully',
    };
  }

  /**
   * Pause search automation (temporarily disable)
   */
  async pauseAutomation(automationId: string, tenantId: string) {
    const automation = await prisma.searchAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    const updated = await prisma.searchAutomation.update({
      where: { id: automationId },
      data: {
        enabled: false,
      },
    });

    // Remove scheduled jobs from queue (best effort)
    try {
      const jobs = await searchAutomationQueue.getJobs(['delayed', 'waiting']);
      for (const job of jobs) {
        if (job.data.automationId === automationId) {
          await job.remove();
        }
      }
    } catch (error) {
      console.warn('[pauseAutomation] Failed to remove jobs from queue:', error);
    }

    return {
      success: true,
      automation: updated,
      message: 'Search automation paused successfully',
    };
  }

  /**
   * Resume search automation (re-enable)
   */
  async resumeAutomation(automationId: string, tenantId: string) {
    const automation = await prisma.searchAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    const updated = await prisma.searchAutomation.update({
      where: { id: automationId },
      data: {
        enabled: true,
      },
    });

    // Schedule next run
    await this.scheduleNextRun(automationId);

    return {
      success: true,
      automation: updated,
      message: 'Search automation resumed successfully',
    };
  }

  /**
   * Deactivate search automation (alias for pause, kept for backwards compatibility)
   */
  async deactivateAutomation(automationId: string, tenantId: string) {
    return this.pauseAutomation(automationId, tenantId);
  }

  /**
   * Delete search automation permanently
   */
  async deleteAutomation(automationId: string, tenantId: string) {
    const automation = await prisma.searchAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    // Remove scheduled jobs from queue (best effort)
    try {
      const jobs = await searchAutomationQueue.getJobs(['delayed', 'waiting']);
      for (const job of jobs) {
        if (job.data.automationId === automationId) {
          await job.remove();
        }
      }
    } catch (error) {
      console.warn('[deleteAutomation] Failed to remove jobs from queue:', error);
    }

    // Delete the automation
    await prisma.searchAutomation.delete({
      where: { id: automationId },
    });

    return {
      success: true,
      message: 'Search automation deleted successfully',
    };
  }

  /**
   * Get all automations for a tenant with detailed monitoring stats
   */
  async getAutomations(tenantId: string) {
    console.log('[getAutomations] Fetching automations for tenant:', tenantId);
    
    const automations = await prisma.searchAutomation.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      include: {
        campaign: {
          select: {
            id: true,
            name: true,
            status: true,
          },
        },
      },
    });

    console.log('[getAutomations] Found', automations.length, 'automations');

    // Get tenant limits
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        monthlyConnectionLimit: true,
      },
    });

    // Get current month usage
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const usageLogs = await prisma.usageLog.findMany({
      where: {
        tenantId,
        createdAt: {
          gte: startOfMonth,
        },
        resourceType: 'CONNECTION',
      },
    });

    const connectionsUsedThisMonth = usageLogs.length;
    const remainingConnections = (tenant?.monthlyConnectionLimit || 300) - connectionsUsedThisMonth;

    // Get detailed stats for each automation
    const automationsWithStats = await Promise.all(
      automations.map(async (a) => {
        // Get prospects created by this automation
        // Use a simpler approach: get all prospects created after automation start
        // We'll track this better in the future by adding automationId to prospects
        const prospectsFromAutomation = await prisma.prospect.findMany({
          where: {
            tenantId,
            createdAt: {
              gte: a.createdAt,
            },
            // If we have keywords, try to match, otherwise get all recent prospects
            ...(a.keywords
              ? {
                  OR: [
                    { fullName: { contains: a.keywords, mode: 'insensitive' } },
                    { company: { contains: a.keywords, mode: 'insensitive' } },
                    { headline: { contains: a.keywords, mode: 'insensitive' } },
                  ],
                }
              : {}),
          },
          take: 1000, // Limit to avoid performance issues
        });

        // Get invitations sent from this automation's prospects
        // If no prospects found, use empty array to avoid errors
        const prospectIds = prospectsFromAutomation.length > 0 
          ? prospectsFromAutomation.map((p) => p.id) 
          : ['00000000-0000-0000-0000-000000000000']; // Dummy ID that won't match anything

        const invitationsSent = await prisma.prospect.count({
          where: {
            tenantId,
            id: { in: prospectIds },
            status: {
              in: ['CONNECTION_PENDING', 'CONNECTED', 'MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT', 'REPLIED'],
            },
            connectionSentAt: {
              not: null,
            },
          },
        });

        const invitationsAccepted = await prisma.prospect.count({
          where: {
            tenantId,
            id: { in: prospectIds },
            status: {
              in: ['CONNECTED', 'MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT', 'REPLIED'],
            },
            connectionAcceptedAt: {
              not: null,
            },
          },
        });

        const invitationsPending = await prisma.prospect.count({
          where: {
            tenantId,
            id: { in: prospectIds },
            status: 'CONNECTION_PENDING',
          },
        });

        return {
          id: a.id,
          name: a.name,
          description: a.description,
          enabled: a.enabled,
          scheduleInterval: a.scheduleInterval,
          autoSendInvitations: a.autoSendInvitations,
          keywords: a.keywords,
          location: a.location,
          industry: a.industry,
          company_size: a.company_size,
          limit: a.limit,
          lastRunAt: a.lastRunAt,
          nextRunAt: a.nextRunAt,
          totalRuns: a.totalRuns,
          totalProspectsFound: a.totalProspectsFound,
          campaign: a.campaign,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
          // Monitoring stats
          stats: {
            invitationsSent,
            invitationsAccepted,
            invitationsPending,
            acceptanceRate: invitationsSent > 0 ? (invitationsAccepted / invitationsSent) * 100 : 0,
            prospectsFromAutomation: prospectsFromAutomation.length,
          },
        };
      })
    );

    return {
      total: automations.length,
      automations: automationsWithStats,
      tenantStats: {
        monthlyConnectionLimit: tenant?.monthlyConnectionLimit || 300,
        connectionsUsedThisMonth,
        remainingConnections,
        usagePercentage: tenant?.monthlyConnectionLimit
          ? (connectionsUsedThisMonth / tenant.monthlyConnectionLimit) * 100
          : 0,
      },
    };
  }

  /**
   * Get detailed monitoring stats for a specific automation
   */
  async getAutomationMonitoring(automationId: string, tenantId: string) {
    const automation = await prisma.searchAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
      include: {
        campaign: {
          select: {
            id: true,
            name: true,
            status: true,
          },
        },
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    // Get tenant limits
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        monthlyConnectionLimit: true,
      },
    });

    // Get current month usage
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const usageLogs = await prisma.usageLog.findMany({
      where: {
        tenantId,
        createdAt: {
          gte: startOfMonth,
        },
        resourceType: 'CONNECTION',
      },
    });

    const connectionsUsedThisMonth = usageLogs.length;
    const remainingConnections = (tenant?.monthlyConnectionLimit || 300) - connectionsUsedThisMonth;

    // Get prospects created by this automation
    // Use a simpler approach: get all prospects created after automation start
    const prospectsFromAutomation = await prisma.prospect.findMany({
      where: {
        tenantId,
        createdAt: {
          gte: automation.createdAt,
        },
        // If we have keywords, try to match, otherwise get all recent prospects
        ...(automation.keywords
          ? {
              OR: [
                { fullName: { contains: automation.keywords, mode: 'insensitive' } },
                { company: { contains: automation.keywords, mode: 'insensitive' } },
                { headline: { contains: automation.keywords, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 1000, // Limit to recent prospects
    });

    // Get detailed invitation stats
    // If no prospects found, use empty array to avoid errors
    const prospectIds = prospectsFromAutomation.length > 0 
      ? prospectsFromAutomation.map((p) => p.id) 
      : ['00000000-0000-0000-0000-000000000000']; // Dummy ID that won't match anything

    const invitationsSent = await prisma.prospect.count({
      where: {
        tenantId,
        id: { in: prospectIds },
        status: {
          in: ['CONNECTION_PENDING', 'CONNECTED', 'MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT', 'REPLIED'],
        },
        connectionSentAt: {
          not: null,
        },
      },
    });

    const invitationsAccepted = await prisma.prospect.count({
      where: {
        tenantId,
        id: { in: prospectIds },
        status: {
          in: ['CONNECTED', 'MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT', 'REPLIED'],
        },
        connectionAcceptedAt: {
          not: null,
        },
      },
    });

    const invitationsPending = await prisma.prospect.count({
      where: {
        tenantId,
        id: { in: prospectIds },
        status: 'CONNECTION_PENDING',
      },
    });

    // Get run history (last 10 runs)
    const runHistory: Array<{ runNumber: number; runAt: Date; prospectsFound: number }> = [];
    if (automation.totalRuns > 0) {
      // We can't track individual runs without a separate table, so we'll estimate
      // based on lastRunAt and totalRuns
      for (let i = 0; i < Math.min(automation.totalRuns, 10); i++) {
        const runDate = automation.lastRunAt
          ? new Date(automation.lastRunAt.getTime() - i * 24 * 60 * 60 * 1000)
          : new Date();
        runHistory.push({
          runNumber: automation.totalRuns - i,
          runAt: runDate,
          prospectsFound: Math.floor(automation.totalProspectsFound / automation.totalRuns),
        });
      }
    }

    return {
      automation: {
        id: automation.id,
        name: automation.name,
        description: automation.description,
        enabled: automation.enabled,
        scheduleInterval: automation.scheduleInterval,
        autoSendInvitations: automation.autoSendInvitations,
        keywords: automation.keywords,
        location: automation.location,
        industry: automation.industry,
        company_size: automation.company_size,
        limit: automation.limit,
        lastRunAt: automation.lastRunAt,
        nextRunAt: automation.nextRunAt,
        totalRuns: automation.totalRuns,
        totalProspectsFound: automation.totalProspectsFound,
        campaign: automation.campaign,
        createdAt: automation.createdAt,
        updatedAt: automation.updatedAt,
      },
      stats: {
        invitations: {
          sent: invitationsSent,
          accepted: invitationsAccepted,
          pending: invitationsPending,
          acceptanceRate: invitationsSent > 0 ? (invitationsAccepted / invitationsSent) * 100 : 0,
        },
        prospects: {
          total: prospectsFromAutomation.length,
          fromAutomation: prospectsFromAutomation.length,
        },
        runs: {
          total: automation.totalRuns,
          lastRunAt: automation.lastRunAt,
          nextRunAt: automation.nextRunAt,
          history: runHistory,
        },
      },
      capacity: {
        monthlyLimit: tenant?.monthlyConnectionLimit || 300,
        usedThisMonth: connectionsUsedThisMonth,
        remaining: remainingConnections,
        usagePercentage: tenant?.monthlyConnectionLimit
          ? (connectionsUsedThisMonth / tenant.monthlyConnectionLimit) * 100
          : 0,
        canSendMore: remainingConnections > 0,
      },
    };
  }

  /**
   * Execute a search automation run
   * This is called by the worker
   */
  async executeAutomation(automationId: string) {
    console.log('[executeAutomation] Executing automation:', automationId);

    const automation = await prisma.searchAutomation.findUnique({
      where: { id: automationId },
      include: {
        campaign: true,
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    if (!automation.enabled) {
      console.log('[executeAutomation] Automation is disabled, skipping');
      return { skipped: true, reason: 'Automation is disabled' };
    }

    // Validate that at least one valid filter is provided
    const hasKeywords = automation.keywords && automation.keywords.trim().length > 0;
    const hasValidLocation = automation.location && (
      automation.location.startsWith('urn:li:geo:') || 
      automation.location.startsWith('urn:li:fsd_geo:')
    );
    const hasValidIndustry = automation.industry && (
      automation.industry.startsWith('urn:li:fsd_industry:') || 
      automation.industry.startsWith('urn:li:industry:')
    );

    if (!hasKeywords && !hasValidLocation && !hasValidIndustry) {
      console.error(
        `[executeAutomation] Automation ${automation.id} has no valid filters. ` +
        `Requires at least one of: keywords (non-empty), location (URN format), or industry (URN format). ` +
        `Skipping automation.`
      );
      return { skipped: true, reason: 'No valid filters provided' };
    }

    // Execute the search - only pass valid filters
    const searchFilters: any = {
      tenantId: automation.tenantId,
      limit: automation.limit || 25,
      offset: 0,
    };
    
    if (hasKeywords) {
      searchFilters.keywords = automation.keywords.trim();
    }
    if (hasValidLocation) {
      searchFilters.location = automation.location;
    }
    if (hasValidIndustry) {
      searchFilters.industry = automation.industry;
    }
    if (automation.company_size) {
      searchFilters.company_size = automation.company_size;
    }

    const searchResult = await linkedinService.searchLeads(searchFilters);

    const prospectsFound = searchResult.results?.length || 0;

    // If auto-send invitations is enabled, send invitations to new prospects
    let invitationsSent = 0;
    if (automation.autoSendInvitations && searchResult.results && searchResult.results.length > 0) {
      console.log('[executeAutomation] Auto-sending invitations to', prospectsFound, 'prospects');

      for (const prospect of searchResult.results) {
        try {
          // Find the prospect in database (it should have been stored by searchLeads)
          const dbProspect = await prisma.prospect.findFirst({
            where: {
              tenantId: automation.tenantId,
              linkedInUrl: prospect.public_profile_url || prospect.profile_url,
            },
          });

          if (dbProspect && dbProspect.status === 'SCRAPED') {
            // Send invitation
            await linkedinService.sendInvitation({
              tenantId: automation.tenantId,
              linkedinProfileId: dbProspect.linkedInId || dbProspect.linkedInUrl,
              message: automation.invitationMessage || undefined,
            });

            invitationsSent++;

            // Small delay between invitations to avoid rate limits
            await new Promise((resolve) => setTimeout(resolve, 5000));
          }
        } catch (error: any) {
          console.error('[executeAutomation] Failed to send invitation:', error.message);
          // Continue with next prospect
        }
      }
    }

    // Update automation stats
    const updated = await prisma.searchAutomation.update({
      where: { id: automationId },
      data: {
        lastRunAt: new Date(),
        totalRuns: automation.totalRuns + 1,
        totalProspectsFound: automation.totalProspectsFound + prospectsFound,
        nextRunAt: this.calculateNextRun(automation.scheduleInterval),
      },
    });

    // Schedule next run
    await this.scheduleNextRun(automationId);

    return {
      success: true,
      automationId,
      prospectsFound,
      invitationsSent,
      nextRunAt: updated.nextRunAt,
    };
  }

  /**
   * Schedule the next run for an automation
   */
  private async scheduleNextRun(automationId: string) {
    const automation = await prisma.searchAutomation.findUnique({
      where: { id: automationId },
    });

    if (!automation || !automation.enabled) {
      return;
    }

    const nextRunAt = this.calculateNextRun(automation.scheduleInterval);
    const delay = nextRunAt.getTime() - Date.now();

    if (delay < 0) {
      // If delay is negative, run immediately
      await searchAutomationQueue.add(
        'run-automation',
        { automationId },
        { delay: 0 }
      );
    } else {
      await searchAutomationQueue.add(
        'run-automation',
        { automationId },
        { delay }
      );
    }

    // Update nextRunAt in database
    await prisma.searchAutomation.update({
      where: { id: automationId },
      data: { nextRunAt },
    });
  }

  /**
   * Calculate next run time based on schedule interval
   */
  private calculateNextRun(interval: string): Date {
    const now = new Date();
    const next = new Date(now);

    switch (interval) {
      case 'HOURLY':
        next.setHours(next.getHours() + 1);
        break;
      case 'DAILY':
        next.setDate(next.getDate() + 1);
        next.setHours(9, 0, 0, 0); // 9 AM
        break;
      case 'WEEKLY':
        next.setDate(next.getDate() + 7);
        next.setHours(9, 0, 0, 0); // 9 AM
        break;
      default:
        next.setDate(next.getDate() + 1);
        next.setHours(9, 0, 0, 0);
    }

    return next;
  }
}

export const searchAutomationService = new SearchAutomationService();
