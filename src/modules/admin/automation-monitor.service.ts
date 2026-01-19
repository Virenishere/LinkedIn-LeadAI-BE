import { prisma } from '../../db/prisma/client.js';

/**
 * Automation Monitor Service
 * Provides comprehensive status of all 12 automation steps
 */

interface StepStatus {
  step: number;
  name: string;
  description: string;
  status: 'healthy' | 'warning' | 'error' | 'idle';
  lastRun?: Date | null;
  nextRun?: Date | null;
  stats: Record<string, number | string>;
  issues: string[];
}

interface AutomationOverview {
  overall: {
    status: 'healthy' | 'warning' | 'error';
    activeAutomations: number;
    totalProspects: number;
    totalMessagesSentToday: number;
    totalConnectionsSentToday: number;
  };
  steps: StepStatus[];
  recentActivity: Array<{
    type: string;
    description: string;
    timestamp: Date;
    status: 'success' | 'failed' | 'pending';
  }>;
  cronJobs: Array<{
    name: string;
    schedule: string;
    lastRun?: Date | null;
    status: 'running' | 'idle' | 'error';
  }>;
}

class AutomationMonitorService {
  /**
   * Get comprehensive automation status for all 12 steps
   */
  async getAutomationOverview(): Promise<AutomationOverview> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Get all stats in parallel
    const [
      totalProspects,
      activeAutomations,
      dailyUsage,
      stepStats,
      recentWebhooks,
    ] = await Promise.all([
      prisma.prospect.count(),
      prisma.connectionAutomation.count({ where: { status: 'RUNNING' } }),
      this.getDailyUsage(today),
      this.getAllStepStats(),
      this.getRecentWebhooks(),
    ]);

    const steps = await this.buildStepStatuses(stepStats);
    const overallStatus = this.calculateOverallStatus(steps);

    return {
      overall: {
        status: overallStatus,
        activeAutomations,
        totalProspects,
        totalMessagesSentToday: dailyUsage.messagesSent,
        totalConnectionsSentToday: dailyUsage.connectionsSent,
      },
      steps,
      recentActivity: await this.getRecentActivity(),
      cronJobs: this.getCronJobsStatus(),
    };
  }

  /**
   * Get daily usage stats across all accounts
   */
  private async getDailyUsage(today: Date) {
    const usage = await prisma.dailyAccountUsage.aggregate({
      where: {
        date: {
          gte: today,
        },
      },
      _sum: {
        connectionsSent: true,
        messagesSent: true,
        inMailsSent: true,
        postsLikedToday: true,
      },
    });

    return {
      connectionsSent: usage._sum.connectionsSent || 0,
      messagesSent: usage._sum.messagesSent || 0,
      inMailsSent: usage._sum.inMailsSent || 0,
      postsLiked: usage._sum.postsLikedToday || 0,
    };
  }

  /**
   * Get stats for all automation steps
   * Optimized to use groupBy queries to reduce database connections
   */
  private async getAllStepStats() {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Batch 1: Get all status counts in a single groupBy query
    const statusCounts = await prisma.prospect.groupBy({
      by: ['status'],
      _count: {
        id: true,
      },
    });

    // Batch 2: Get open/closed profile counts in a single groupBy query
    const profileTypeCounts = await prisma.prospect.groupBy({
      by: ['isOpenProfile'],
      _count: {
        id: true,
      },
    });

    // Batch 3: Get source-based counts (SALES_NAV)
    const [salesNavTotal, salesNavToday] = await Promise.all([
      prisma.prospect.count({ where: { source: { contains: 'SALES_NAV' } } }),
      prisma.prospect.count({ 
        where: { 
          source: { contains: 'SALES_NAV' },
          createdAt: { gte: yesterday }
        } 
      }),
    ]);

    // Batch 4: Get complex queries that can't be grouped
    // Use groupBy for catchup anniversaries to reduce queries
    const [
      pendingEnrichment,
      pendingMessageGen,
      scrapingCursors,
      activeAIChats,
      catchupStatusCounts,
    ] = await Promise.all([
      prisma.prospect.count({ 
        where: { 
          status: { in: ['IN_PIPELINE', 'ACCEPTED_REQUEST'] },
          profileSummary: null 
        } 
      }),
      prisma.prospect.count({ 
        where: { 
          status: 'ACCEPTED_REQUEST',
          profileSummary: { not: null },
          adjustedMessage1: null 
        } 
      }),
      prisma.scrapingCursor.findMany({
        select: {
          id: true,
          isComplete: true,
          lastScrapedAt: true,
          scrapedToday: true,
          dailyLimit: true,
          totalItemsFound: true,
        },
        take: 10,
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.aIChat.count({ where: { status: 'ACTIVE' } }),
      prisma.catchupAnniversary.groupBy({
        by: ['wishStatus'],
        _count: {
          id: true,
        },
      }),
    ]);

    // Extract catchup counts from groupBy result
    const catchupStatusMap = new Map<string, number>();
    catchupStatusCounts.forEach((item) => {
      catchupStatusMap.set(item.wishStatus || 'UNKNOWN', item._count.id);
    });
    const pendingWishes = catchupStatusMap.get('PENDING') || 0;
    const sentWishes = catchupStatusMap.get('SENT') || 0;

    // Convert status counts array to map
    const statusMap = new Map<string, number>();
    statusCounts.forEach((item) => {
      statusMap.set(item.status, item._count.id);
    });

    // Convert profile type counts to map
    const openProfiles = profileTypeCounts.find((p) => p.isOpenProfile === true)?._count.id || 0;
    const closedProfiles = profileTypeCounts.find((p) => p.isOpenProfile === false)?._count.id || 0;

    // Extract all status-based counts
    const inPipeline = statusMap.get('IN_PIPELINE') || 0;
    const requestInQueue = statusMap.get('REQUEST_IN_QUEUE') || 0;
    const connectionPending = statusMap.get('CONNECTION_PENDING') || 0;
    const connectionFailed = statusMap.get('CONNECTION_REQUEST_FAILED') || 0;
    const acceptedRequests = statusMap.get('ACCEPTED_REQUEST') || 0;
    const enriched = statusMap.get('ENRICHED') || 0;
    const readyToSend = statusMap.get('READY_TO_SEND') || 0;
    const message1Sent = statusMap.get('MESSAGE_1_SENT') || 0;
    const message2Sent = statusMap.get('MESSAGE_2_SENT') || 0;
    const message3Sent = statusMap.get('MESSAGE_3_SENT') || 0;
    const inmailReadyToReview = statusMap.get('INMAIL_READY_TO_REVIEW') || 0;
    const inmailSent = statusMap.get('INMAIL_SENT') || 0;
    const inmailFollowUp = statusMap.get('INMAIL_FOLLOW_UP') || 0;
    const replied = statusMap.get('REPLIED') || 0;
    const hotLeads = statusMap.get('HOT_LEAD') || 0;
    const ltfu = statusMap.get('LTFU') || 0;
    const dq = statusMap.get('DQ') || 0;

    const scrapedProspects = salesNavTotal;
    const scrapedToday = salesNavToday;

    return {
      step1: { scrapedProspects, scrapedToday, scrapingCursors },
      step2: { openProfiles, closedProfiles },
      step3: { inPipeline, requestInQueue },
      step4: { connectionPending, connectionFailed },
      step5: { acceptedRequests },
      step6: { enriched, pendingEnrichment },
      step7: { readyToSend, pendingMessageGen },
      step8: { message1Sent, message2Sent, message3Sent },
      step9: { inmailReadyToReview, inmailSent, inmailFollowUp },
      step11: { replied, hotLeads },
      additional: { ltfu, dq, activeAIChats, pendingWishes, sentWishes },
    };
  }

  /**
   * Build detailed status for each step
   */
  private async buildStepStatuses(stats: Awaited<ReturnType<typeof this.getAllStepStats>>): Promise<StepStatus[]> {
    return [
      {
        step: 1,
        name: 'Scraper',
        description: 'Scrapes prospects from Sales Navigator',
        status: stats.step1.scrapedToday > 0 ? 'healthy' : stats.step1.scrapedProspects > 0 ? 'idle' : 'warning',
        stats: {
          'Total Scraped': stats.step1.scrapedProspects,
          'Scraped Today': stats.step1.scrapedToday,
          'Active Cursors': stats.step1.scrapingCursors.filter(c => !c.isComplete).length,
        },
        issues: stats.step1.scrapedToday === 0 && stats.step1.scrapingCursors.length > 0 
          ? ['No prospects scraped today'] : [],
      },
      {
        step: 2,
        name: 'Sorter',
        description: 'Categorizes Open vs Closed profiles',
        status: 'healthy',
        stats: {
          'Open Profiles': stats.step2.openProfiles,
          'Closed Profiles': stats.step2.closedProfiles,
          'Total': stats.step2.openProfiles + stats.step2.closedProfiles,
        },
        issues: [],
      },
      {
        step: 3,
        name: 'Queue Manager',
        description: 'Assigns daily flows and manages queues',
        status: stats.step3.requestInQueue > 0 || stats.step3.inPipeline > 0 ? 'healthy' : 'idle',
        stats: {
          'In Pipeline': stats.step3.inPipeline,
          'In Request Queue': stats.step3.requestInQueue,
        },
        issues: [],
      },
      {
        step: 4,
        name: 'Request Sender',
        description: 'Sends connection requests with delays',
        status: stats.step4.connectionFailed > 10 ? 'warning' : 'healthy',
        stats: {
          'Pending Connections': stats.step4.connectionPending,
          'Failed Requests': stats.step4.connectionFailed,
        },
        issues: stats.step4.connectionFailed > 10 
          ? [`${stats.step4.connectionFailed} connection requests have failed`] : [],
      },
      {
        step: 5,
        name: 'Sync Checker',
        description: 'Syncs accepted connections from LinkedIn',
        status: 'healthy',
        stats: {
          'Accepted Requests': stats.step5.acceptedRequests,
        },
        issues: [],
      },
      {
        step: 6,
        name: 'Profile Reader (AI)',
        description: 'Analyzes profiles using AI',
        status: stats.step6.pendingEnrichment > 50 ? 'warning' : 'healthy',
        stats: {
          'Enriched Profiles': stats.step6.enriched,
          'Pending Enrichment': stats.step6.pendingEnrichment,
        },
        issues: stats.step6.pendingEnrichment > 50 
          ? [`${stats.step6.pendingEnrichment} profiles waiting for AI analysis`] : [],
      },
      {
        step: 7,
        name: 'Message Writer (AI)',
        description: 'Generates personalized messages',
        status: stats.step7.pendingMessageGen > 20 ? 'warning' : 'healthy',
        stats: {
          'Ready to Send': stats.step7.readyToSend,
          'Pending Message Gen': stats.step7.pendingMessageGen,
        },
        issues: stats.step7.pendingMessageGen > 20 
          ? [`${stats.step7.pendingMessageGen} prospects waiting for message generation`] : [],
      },
      {
        step: 8,
        name: 'Message Sender',
        description: 'Sends messages with follow-up timing',
        status: 'healthy',
        stats: {
          'Message 1 Sent': stats.step8.message1Sent,
          'Message 2 Sent': stats.step8.message2Sent,
          'Message 3 Sent': stats.step8.message3Sent,
          'Total in Sequence': stats.step8.message1Sent + stats.step8.message2Sent + stats.step8.message3Sent,
        },
        issues: [],
      },
      {
        step: 9,
        name: 'InMail Handler',
        description: 'Handles InMail for Open Profiles',
        status: 'healthy',
        stats: {
          'Ready to Review': stats.step9.inmailReadyToReview,
          'InMails Sent': stats.step9.inmailSent,
          'Follow-up Needed': stats.step9.inmailFollowUp,
        },
        issues: [],
      },
      {
        step: 10,
        name: 'Approval Gate',
        description: 'Manual review before sending (optional)',
        status: 'idle',
        stats: {
          'Awaiting Approval': stats.step7.readyToSend,
        },
        issues: [],
      },
      {
        step: 11,
        name: 'Listener (Webhook)',
        description: 'Detects replies and stops automation',
        status: 'healthy',
        stats: {
          'Total Replies': stats.step11.replied,
          'Hot Leads': stats.step11.hotLeads,
        },
        issues: [],
      },
      {
        step: 12,
        name: 'Manual Takeover',
        description: 'You take over when they reply',
        status: 'healthy',
        stats: {
          'Replied (Your Turn)': stats.step11.replied,
          'Hot Leads': stats.step11.hotLeads,
          'LTFU': stats.additional.ltfu,
          'Disqualified': stats.additional.dq,
        },
        issues: [],
      },
    ];
  }

  /**
   * Get recent webhook activity
   */
  private async getRecentWebhooks() {
    return prisma.webhookEvent.findMany({
      select: {
        id: true,
        type: true,
        processed: true,
        processedAt: true,
        errorMessage: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }

  /**
   * Get recent activity for the dashboard
   */
  private async getRecentActivity() {
    const [recentWebhooks, recentProspects, recentMessages] = await Promise.all([
      prisma.webhookEvent.findMany({
        select: { type: true, createdAt: true, processed: true, errorMessage: true },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.prospect.findMany({
        select: { fullName: true, status: true, createdAt: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' },
        take: 10,
      }),
      prisma.message.findMany({
        select: { status: true, sentAt: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    const activities: AutomationOverview['recentActivity'] = [];

    // Add webhook activities
    for (const webhook of recentWebhooks) {
      activities.push({
        type: 'Webhook',
        description: `${webhook.type} event ${webhook.processed ? 'processed' : 'pending'}`,
        timestamp: webhook.createdAt,
        status: webhook.errorMessage ? 'failed' : webhook.processed ? 'success' : 'pending',
      });
    }

    // Add prospect activities
    for (const prospect of recentProspects) {
      activities.push({
        type: 'Prospect',
        description: `${prospect.fullName} - ${prospect.status}`,
        timestamp: prospect.updatedAt,
        status: 'success',
      });
    }

    // Sort by timestamp and return top 20
    return activities
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
      .slice(0, 20);
  }

  /**
   * Get cron jobs status
   */
  private getCronJobsStatus(): AutomationOverview['cronJobs'] {
    return [
      { name: 'Daily Flow Assignment', schedule: '0 7 * * 1-6', status: 'running' },
      { name: 'Connection Automation', schedule: '0 9, 30 12, 58 15 * * 1-6', status: 'running' },
      { name: 'Connection Sync', schedule: 'Every 2-4 hours', status: 'running' },
      { name: 'AI Profile Analysis', schedule: 'Every 15 minutes', status: 'running' },
      { name: 'AI Message Generation', schedule: '0 9, 30 17 * * *', status: 'running' },
      { name: 'Message Sending', schedule: '30 9, 0 13, 30 16 * * 1-6', status: 'running' },
      { name: 'InMail Generation', schedule: '30 9, 0 18 * * *', status: 'running' },
      { name: 'InMail Sending', schedule: 'Every 2 hours (business hours)', status: 'running' },
      { name: 'InMail Follow-up', schedule: '0 10 * * *', status: 'running' },
      { name: 'Daily Limits Reset', schedule: '0 0 * * *', status: 'running' },
      { name: 'Webhook Cleanup', schedule: 'Daily', status: 'running' },
    ];
  }

  /**
   * Calculate overall system status
   */
  private calculateOverallStatus(steps: StepStatus[]): 'healthy' | 'warning' | 'error' {
    const hasError = steps.some(s => s.status === 'error');
    const hasWarning = steps.some(s => s.status === 'warning');
    
    if (hasError) return 'error';
    if (hasWarning) return 'warning';
    return 'healthy';
  }

  /**
   * Get detailed stats for a specific step
   */
  async getStepDetails(stepNumber: number) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    switch (stepNumber) {
      case 1: // Scraper
        const scrapingCursors = await prisma.scrapingCursor.findMany({
          include: { searchAutomation: { select: { name: true, keywords: true } } },
          orderBy: { updatedAt: 'desc' },
        });
        const recentlyScraped = await prisma.prospect.findMany({
          where: { source: { contains: 'SALES_NAV' } },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { id: true, fullName: true, company: true, createdAt: true, status: true },
        });
        return { scrapingCursors, recentlyScraped };

      case 4: // Connection Requests
        const runningAutomations = await prisma.connectionAutomation.findMany({
          where: { status: 'RUNNING' },
          include: { linkedInAccount: { select: { profileName: true } } },
        });
        const dailyUsage = await prisma.dailyAccountUsage.findMany({
          where: { date: { gte: today } },
          include: { linkedInAccount: { select: { profileName: true } } },
        });
        return { runningAutomations, dailyUsage };

      case 8: // Message Sending
        const pendingMessages = await prisma.prospect.findMany({
          where: {
            OR: [
              { status: 'READY_TO_SEND', sentFirstMessage: false },
              { status: 'MESSAGE_1_SENT', sentSecondMessage: false },
              { status: 'MESSAGE_2_SENT', sentThirdMessage: false },
            ],
          },
          select: {
            id: true,
            fullName: true,
            status: true,
            nextFollowUpDate: true,
            firstMessageSentAt: true,
            secondMessageSentAt: true,
          },
          orderBy: { nextFollowUpDate: 'asc' },
          take: 50,
        });
        return { pendingMessages };

      case 11: // Webhooks
        const recentWebhooks = await prisma.webhookEvent.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
        });
        const webhookStats = await prisma.webhookEvent.groupBy({
          by: ['type'],
          _count: true,
        });
        return { recentWebhooks, webhookStats };

      default:
        return null;
    }
  }

  /**
   * Get funnel analytics
   * Optimized to use a single groupBy query instead of multiple count queries
   */
  async getFunnelAnalytics() {
    // Use a single groupBy query to get all status counts at once
    const statusCounts = await prisma.prospect.groupBy({
      by: ['status'],
      _count: {
        id: true,
      },
    });

    // Convert array to map for easy lookup
    const statusMap = new Map<string, number>();
    statusCounts.forEach((item) => {
      statusMap.set(item.status, item._count.id);
    });

    // Extract counts with defaults
    const scraped = statusMap.get('SCRAPED') || 0;
    const inPipeline = statusMap.get('IN_PIPELINE') || 0;
    const connectionPending = statusMap.get('CONNECTION_PENDING') || 0;
    const accepted = statusMap.get('ACCEPTED_REQUEST') || 0;
    const readyToSend = statusMap.get('READY_TO_SEND') || 0;
    const message1 = statusMap.get('MESSAGE_1_SENT') || 0;
    const message2 = statusMap.get('MESSAGE_2_SENT') || 0;
    const message3 = statusMap.get('MESSAGE_3_SENT') || 0;
    const replied = statusMap.get('REPLIED') || 0;
    const hotLeads = statusMap.get('HOT_LEAD') || 0;

    const total = scraped + inPipeline + connectionPending + accepted + readyToSend + message1 + message2 + message3 + replied + hotLeads;

    return {
      funnel: [
        { stage: 'Scraped', count: scraped, percentage: total > 0 ? (scraped / total * 100).toFixed(1) : 0 },
        { stage: 'In Pipeline', count: inPipeline, percentage: total > 0 ? (inPipeline / total * 100).toFixed(1) : 0 },
        { stage: 'Connection Pending', count: connectionPending, percentage: total > 0 ? (connectionPending / total * 100).toFixed(1) : 0 },
        { stage: 'Accepted', count: accepted, percentage: total > 0 ? (accepted / total * 100).toFixed(1) : 0 },
        { stage: 'Ready to Send', count: readyToSend, percentage: total > 0 ? (readyToSend / total * 100).toFixed(1) : 0 },
        { stage: 'Message 1 Sent', count: message1, percentage: total > 0 ? (message1 / total * 100).toFixed(1) : 0 },
        { stage: 'Message 2 Sent', count: message2, percentage: total > 0 ? (message2 / total * 100).toFixed(1) : 0 },
        { stage: 'Message 3 Sent', count: message3, percentage: total > 0 ? (message3 / total * 100).toFixed(1) : 0 },
        { stage: 'Replied', count: replied, percentage: total > 0 ? (replied / total * 100).toFixed(1) : 0 },
        { stage: 'Hot Leads', count: hotLeads, percentage: total > 0 ? (hotLeads / total * 100).toFixed(1) : 0 },
      ],
      conversionRates: {
        scrapeToAccept: connectionPending > 0 ? ((accepted / connectionPending) * 100).toFixed(1) : 0,
        acceptToReply: (accepted + message1 + message2 + message3) > 0 
          ? ((replied / (accepted + message1 + message2 + message3)) * 100).toFixed(1) : 0,
        replyToHotLead: replied > 0 ? ((hotLeads / replied) * 100).toFixed(1) : 0,
      },
      total,
    };
  }

  /**
   * Trigger a specific cron job manually
   */
  async triggerCronJob(jobName: string) {
    // This would call the appropriate cron trigger function
    // For now, we'll import and call them directly
    const triggers: Record<string, () => Promise<any>> = {};

    try {
      // Dynamic imports to avoid circular dependencies
      const { triggerConnectionSync } = await import('../../crons/sync-accepted-connections.js');
      const { triggerProfileAnalysis } = await import('../../crons/process-ai-profile-analysis.js');
      const { triggerMessageGeneration } = await import('../../crons/process-ai-message-generation.js');
      const { triggerMessageSending } = await import('../../crons/process-message-sending.js');
      const { triggerConnectionAutomation } = await import('../../crons/process-connection-automations.js');
      const { triggerInmailGeneration } = await import('../../crons/process-inmail-generation.js');

      triggers['connection-sync'] = triggerConnectionSync;
      triggers['profile-analysis'] = triggerProfileAnalysis;
      triggers['message-generation'] = triggerMessageGeneration;
      triggers['message-sending'] = triggerMessageSending;
      triggers['connection-automation'] = triggerConnectionAutomation;
      triggers['inmail-generation'] = triggerInmailGeneration;

      if (triggers[jobName]) {
        const result = await triggers[jobName]();
        return { success: true, result };
      }

      return { success: false, error: `Unknown job: ${jobName}` };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
}

export const automationMonitorService = new AutomationMonitorService();

