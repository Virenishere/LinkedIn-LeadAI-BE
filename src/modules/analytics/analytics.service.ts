import { prisma } from '../../db/prisma/client.js';
import type { Prisma } from '../../generated/prisma/index.js';

/**
 * Analytics Service
 * Provides analytics and reporting functionality
 */

class AnalyticsService {
  /**
   * Get dashboard overview with KPIs
   */
  async getDashboard(tenantId: string, campaignId?: string) {
    const where: Prisma.ProspectWhereInput = {
      tenantId,
      ...(campaignId && { campaignId }),
    };

    // Get prospect counts by status
    const prospectsByStatus = await prisma.prospect.groupBy({
      by: ['status'],
      where,
      _count: true,
    });

    const statusCounts = prospectsByStatus.reduce((acc, item) => {
      acc[item.status] = item._count;
      return acc;
    }, {} as Record<string, number>);

    // Total prospects
    const totalProspects = await prisma.prospect.count({ where });

    // Connections sent
    const connectionsSent = await prisma.prospect.count({
      where: {
        ...where,
        connectionSentAt: { not: null },
      },
    });

    // Connections accepted
    const connectionsAccepted = await prisma.prospect.count({
      where: {
        ...where,
        status: 'CONNECTED',
      },
    });

    // Calculate acceptance rate
    const acceptanceRate = connectionsSent > 0 ? (connectionsAccepted / connectionsSent) * 100 : 0;

    // Messages sent
    const messagesSent = await prisma.message.count({
      where: {
        prospect: {
          tenantId,
          ...(campaignId && { campaignId }),
        },
        status: {
          in: ['SENT', 'DELIVERED', 'READ'],
        },
      },
    });

    // Replies received
    const repliesReceived = await prisma.prospect.count({
      where: {
        ...where,
        status: 'REPLIED',
      },
    });

    // Calculate reply rate
    const replyRate = messagesSent > 0 ? (repliesReceived / messagesSent) * 100 : 0;

    // Get recent activity (last 7 days)
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const recentActivity = {
      connectionsLast7Days: await prisma.prospect.count({
        where: {
          ...where,
          connectionSentAt: { gte: sevenDaysAgo },
        },
      }),
      repliesLast7Days: await prisma.prospect.count({
        where: {
          ...where,
          repliedAt: { gte: sevenDaysAgo },
        },
      }),
    };

    return {
      totalProspects,
      connectionsSent,
      connectionsAccepted,
      acceptanceRate: parseFloat(acceptanceRate.toFixed(2)),
      messagesSent,
      repliesReceived,
      replyRate: parseFloat(replyRate.toFixed(2)),
      pipelineByStatus: statusCounts,
      recentActivity,
    };
  }

  /**
   * Get pipeline metrics with conversion funnel
   */
  async getPipelineMetrics(tenantId: string, campaignId?: string) {
    const where: Prisma.ProspectWhereInput = {
      tenantId,
      ...(campaignId && { campaignId }),
    };

    const funnel = {
      scraped: await prisma.prospect.count({
        where: { ...where, status: 'SCRAPED' },
      }),
      enriched: await prisma.prospect.count({
        where: { ...where, status: 'ENRICHED' },
      }),
      connectionPending: await prisma.prospect.count({
        where: { ...where, status: 'CONNECTION_PENDING' },
      }),
      connected: await prisma.prospect.count({
        where: { ...where, status: 'CONNECTED' },
      }),
      message1Sent: await prisma.prospect.count({
        where: { ...where, status: 'MESSAGE_1_SENT' },
      }),
      message2Sent: await prisma.prospect.count({
        where: { ...where, status: 'MESSAGE_2_SENT' },
      }),
      message3Sent: await prisma.prospect.count({
        where: { ...where, status: 'MESSAGE_3_SENT' },
      }),
      replied: await prisma.prospect.count({
        where: { ...where, status: 'REPLIED' },
      }),
      notInterested: await prisma.prospect.count({
        where: { ...where, status: 'NOT_INTERESTED' },
      }),
    };

    // Calculate conversion rates
    const total = funnel.scraped || 1;
    const conversions = {
      scrapedToConnection: ((funnel.connectionPending / total) * 100).toFixed(2),
      connectionToAccepted: ((funnel.connected / (funnel.connectionPending || 1)) * 100).toFixed(2),
      connectedToMessage: ((funnel.message1Sent / (funnel.connected || 1)) * 100).toFixed(2),
      messageToReply: ((funnel.replied / (funnel.message1Sent || 1)) * 100).toFixed(2),
    };

    return {
      funnel,
      conversions,
    };
  }

  /**
   * Get message performance metrics
   */
  async getMessageMetrics(tenantId: string, campaignId?: string) {
    const where: Prisma.MessageWhereInput = {
      prospect: {
        tenantId,
        ...(campaignId && { campaignId }),
      },
    };

    // Messages by sequence
    const messagesBySequence = await prisma.message.groupBy({
      by: ['sequence'],
      where,
      _count: true,
    });

    // Messages by status
    const messagesByStatus = await prisma.message.groupBy({
      by: ['status'],
      where,
      _count: true,
    });

    // Get response rates per sequence
    const sequence1Count = await prisma.message.count({
      where: { ...where, sequence: 1, status: 'SENT' },
    });

    const sequence2Count = await prisma.message.count({
      where: { ...where, sequence: 2, status: 'SENT' },
    });

    const sequence3Count = await prisma.message.count({
      where: { ...where, sequence: 3, status: 'SENT' },
    });

    const repliesAfterSeq1 = await prisma.prospect.count({
      where: {
        tenantId,
        ...(campaignId && { campaignId }),
        status: 'REPLIED',
        messages: {
          some: { sequence: 1, status: 'SENT' },
        },
      },
    });

    return {
      messagesBySequence: messagesBySequence.reduce((acc, item) => {
        acc[`sequence${item.sequence}`] = item._count;
        return acc;
      }, {} as Record<string, number>),
      messagesByStatus: messagesByStatus.reduce((acc, item) => {
        acc[item.status] = item._count;
        return acc;
      }, {} as Record<string, number>),
      responseRates: {
        sequence1: sequence1Count > 0 ? ((repliesAfterSeq1 / sequence1Count) * 100).toFixed(2) : '0',
        sequence2: '0', // Can be calculated similarly
        sequence3: '0',
      },
    };
  }

  /**
   * Get campaign statistics
   */
  async getCampaignStats(campaignId: string, tenantId: string) {
    const campaign = await prisma.campaign.findFirst({
      where: {
        id: campaignId,
        tenantId,
      },
      include: {
        prospects: {
          select: {
            status: true,
          },
        },
        messageTemplates: true,
      },
    });

    if (!campaign) {
      throw new Error('Campaign not found');
    }

    const statusCounts = campaign.prospects.reduce((acc, p) => {
      acc[p.status] = (acc[p.status] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    return {
      campaign: {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
        createdAt: campaign.createdAt,
      },
      totalProspects: campaign.prospects.length,
      prospectsByStatus: statusCounts,
      messageTemplates: campaign.messageTemplates.length,
      settings: {
        dailyConnectionLimit: campaign.dailyConnectionLimit,
        messageSequenceEnabled: campaign.messageSequenceEnabled,
      },
    };
  }

  /**
   * Get time-series data for charts
   * Returns daily counts for prospects created, connections sent, and replies received
   */
  async getTimeSeriesData(tenantId: string, days: number = 30) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    startDate.setHours(0, 0, 0, 0);

    // Get all prospects created in the date range
    const prospectsCreatedData = await prisma.prospect.findMany({
      where: {
        tenantId,
        createdAt: {
          gte: startDate,
        },
      },
      select: {
        createdAt: true,
      },
    });

    // Get all connections sent in the date range
    const connectionsSentData = await prisma.prospect.findMany({
      where: {
        tenantId,
        connectionSentAt: {
          gte: startDate,
          not: null,
        },
      },
      select: {
        connectionSentAt: true,
      },
    });

    // Get all replies received in the date range
    const repliesReceivedData = await prisma.prospect.findMany({
      where: {
        tenantId,
        repliedAt: {
          gte: startDate,
          not: null,
        },
      },
      select: {
        repliedAt: true,
      },
    });

    // Group by date
    const prospectsCreatedMap = new Map<string, number>();
    const connectionsSentMap = new Map<string, number>();
    const repliesReceivedMap = new Map<string, number>();

    prospectsCreatedData.forEach((item) => {
      const dateStr = item.createdAt.toISOString().split('T')[0];
      prospectsCreatedMap.set(dateStr, (prospectsCreatedMap.get(dateStr) || 0) + 1);
    });

    connectionsSentData.forEach((item) => {
      if (item.connectionSentAt) {
        const dateStr = item.connectionSentAt.toISOString().split('T')[0];
        connectionsSentMap.set(dateStr, (connectionsSentMap.get(dateStr) || 0) + 1);
      }
    });

    repliesReceivedData.forEach((item) => {
      if (item.repliedAt) {
        const dateStr = item.repliedAt.toISOString().split('T')[0];
        repliesReceivedMap.set(dateStr, (repliesReceivedMap.get(dateStr) || 0) + 1);
      }
    });

    // Fill in all dates in the range for continuous chart data
    const prospectsCreated: Array<{ date: string; count: number }> = [];
    const connectionsSent: Array<{ date: string; count: number }> = [];
    const repliesReceived: Array<{ date: string; count: number }> = [];

    for (let i = 0; i < days; i++) {
      const date = new Date(startDate);
      date.setDate(date.getDate() + i);
      const dateStr = date.toISOString().split('T')[0];

      prospectsCreated.push({
        date: dateStr,
        count: prospectsCreatedMap.get(dateStr) || 0,
      });

      connectionsSent.push({
        date: dateStr,
        count: connectionsSentMap.get(dateStr) || 0,
      });

      repliesReceived.push({
        date: dateStr,
        count: repliesReceivedMap.get(dateStr) || 0,
      });
    }

    return {
      prospectsCreated,
      connectionsSent,
      repliesReceived,
    };
  }

  /**
   * Get daily pipeline distribution data for Daily Activity graph
   * Based on actual pipeline status changes (connection sent, accepted, replied)
   */
  async getDailyPipelineDistribution(tenantId: string, days: number = 30) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    startDate.setHours(0, 0, 0, 0);

    // Get connections sent per day using Prisma query
    const connectionsSentData = await prisma.prospect.findMany({
      where: {
        tenantId,
        connectionSentAt: {
          gte: startDate,
          not: null,
        },
      },
      select: {
        connectionSentAt: true,
      },
    });

    // Get connections accepted per day
    const connectionsAcceptedData = await prisma.prospect.findMany({
      where: {
        tenantId,
        connectionAcceptedAt: {
          gte: startDate,
          not: null,
        },
      },
      select: {
        connectionAcceptedAt: true,
      },
    });

    // Get replies per day
    const repliesData = await prisma.prospect.findMany({
      where: {
        tenantId,
        repliedAt: {
          gte: startDate,
          not: null,
        },
      },
      select: {
        repliedAt: true,
      },
    });

    // Group by date
    const activityMap = new Map<string, {
      connectionsSent: number;
      connectionsAccepted: number;
      replied: number;
    }>();

    // Process connections sent
    connectionsSentData.forEach((item) => {
      if (item.connectionSentAt) {
        const dateStr = item.connectionSentAt.toISOString().split('T')[0];
        const dayData = activityMap.get(dateStr) || {
          connectionsSent: 0,
          connectionsAccepted: 0,
          replied: 0,
        };
        dayData.connectionsSent++;
        activityMap.set(dateStr, dayData);
      }
    });

    // Process connections accepted
    connectionsAcceptedData.forEach((item) => {
      if (item.connectionAcceptedAt) {
        const dateStr = item.connectionAcceptedAt.toISOString().split('T')[0];
        const dayData = activityMap.get(dateStr) || {
          connectionsSent: 0,
          connectionsAccepted: 0,
          replied: 0,
        };
        dayData.connectionsAccepted++;
        activityMap.set(dateStr, dayData);
      }
    });

    // Process replies
    repliesData.forEach((item) => {
      if (item.repliedAt) {
        const dateStr = item.repliedAt.toISOString().split('T')[0];
        const dayData = activityMap.get(dateStr) || {
          connectionsSent: 0,
          connectionsAccepted: 0,
          replied: 0,
        };
        dayData.replied++;
        activityMap.set(dateStr, dayData);
      }
    });

    // Transform to daily format with all dates filled
    const result: Array<{
      date: string;
      connectionsSent: number;
      connectionsAccepted: number;
      replied: number;
      totalActivity: number;
    }> = [];

    // Fill in all dates in the range (ensure continuous data for chart)
    for (let i = 0; i < days; i++) {
      const date = new Date(startDate);
      date.setDate(date.getDate() + i);
      const dateStr = date.toISOString().split('T')[0];
      const dayData = activityMap.get(dateStr) || {
        connectionsSent: 0,
        connectionsAccepted: 0,
        replied: 0,
      };
      result.push({
        date: dateStr,
        connectionsSent: dayData.connectionsSent,
        connectionsAccepted: dayData.connectionsAccepted,
        replied: dayData.replied,
        totalActivity: dayData.connectionsSent + dayData.connectionsAccepted + dayData.replied,
      });
    }

    return result;
  }

  /**
   * Export data to CSV format
   */
  async exportProspects(tenantId: string, campaignId?: string) {
    const where: Prisma.ProspectWhereInput = {
      tenantId,
      ...(campaignId && { campaignId }),
    };

    const prospects = await prisma.prospect.findMany({
      where,
      select: {
        fullName: true,
        firstName: true,
        lastName: true,
        company: true,
        position: true,
        location: true,
        linkedInUrl: true,
        status: true,
        connectionSentAt: true,
        connectionAcceptedAt: true,
        lastMessageAt: true,
        repliedAt: true,
        createdAt: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    // Convert to CSV format
    const csvHeaders = [
      'Full Name',
      'First Name',
      'Last Name',
      'Company',
      'Position',
      'Location',
      'LinkedIn URL',
      'Status',
      'Connection Sent',
      'Connection Accepted',
      'Last Message',
      'Replied',
      'Created',
    ];

    const csvRows = prospects.map((p) => [
      p.fullName,
      p.firstName,
      p.lastName,
      p.company || '',
      p.position || '',
      p.location || '',
      p.linkedInUrl,
      p.status,
      p.connectionSentAt?.toISOString() || '',
      p.connectionAcceptedAt?.toISOString() || '',
      p.lastMessageAt?.toISOString() || '',
      p.repliedAt?.toISOString() || '',
      p.createdAt.toISOString(),
    ]);

    const csv = [csvHeaders, ...csvRows].map((row) => row.join(',')).join('\n');

    return {
      csv,
      filename: `prospects_${tenantId}_${new Date().toISOString().split('T')[0]}.csv`,
      count: prospects.length,
    };
  }
}

export const analyticsService = new AnalyticsService();
