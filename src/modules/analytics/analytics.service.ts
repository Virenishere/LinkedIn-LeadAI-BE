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
   */
  async getTimeSeriesData(tenantId: string, days: number = 30) {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    // Prospects created per day
    const prospectsCreated = await prisma.$queryRaw<Array<{ date: Date; count: bigint }>>`
      SELECT DATE(created_at) as date, COUNT(*)::bigint as count
      FROM "Prospect"
      WHERE tenant_id = ${tenantId}
        AND created_at >= ${startDate}
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `;

    // Connections sent per day
    const connectionsSent = await prisma.$queryRaw<Array<{ date: Date; count: bigint }>>`
      SELECT DATE(connection_sent_at) as date, COUNT(*)::bigint as count
      FROM "Prospect"
      WHERE tenant_id = ${tenantId}
        AND connection_sent_at >= ${startDate}
        AND connection_sent_at IS NOT NULL
      GROUP BY DATE(connection_sent_at)
      ORDER BY date ASC
    `;

    // Replies received per day
    const repliesReceived = await prisma.$queryRaw<Array<{ date: Date; count: bigint }>>`
      SELECT DATE(replied_at) as date, COUNT(*)::bigint as count
      FROM "Prospect"
      WHERE tenant_id = ${tenantId}
        AND replied_at >= ${startDate}
        AND replied_at IS NOT NULL
      GROUP BY DATE(replied_at)
      ORDER BY date ASC
    `;

    return {
      prospectsCreated: prospectsCreated.map((r) => ({
        date: r.date,
        count: Number(r.count),
      })),
      connectionsSent: connectionsSent.map((r) => ({
        date: r.date,
        count: Number(r.count),
      })),
      repliesReceived: repliesReceived.map((r) => ({
        date: r.date,
        count: Number(r.count),
      })),
    };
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
