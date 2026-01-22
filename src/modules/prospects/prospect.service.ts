import { prisma } from '../../db/prisma/client.js';
import { enrichmentQueue } from '../../queues/enrichment.queue.js';
import type { ProspectStatus } from '../../types/prisma.js';
import type { Prisma } from '../../generated/prisma/index.js';

/**
 * Prospect Service
 * Handles prospect management operations
 */

interface ListProspectsFilters {
  status?: ProspectStatus;
  campaignId?: string;
  search?: string;
  page?: number;
  limit?: number;
}

class ProspectService {
  /**
   * List prospects with filters and pagination
   */
  async listProspects(tenantId: string, filters: ListProspectsFilters & { accountId?: string }) {
    const {status, campaignId, search, page = 1, limit = 20, accountId } = filters;

    const where: Prisma.ProspectWhereInput = {
      tenantId,
      ...(status && { status }),
      ...(campaignId && { campaignId }),
      ...(accountId && { linkedInAccountId: accountId }),
      ...(search && {
        OR: [
          { fullName: { contains: search, mode: 'insensitive' as Prisma.QueryMode } },
          { company: { contains: search, mode: 'insensitive' as Prisma.QueryMode } },
          { position: { contains: search, mode: 'insensitive' as Prisma.QueryMode } },
        ],
      }),
    };

    const [prospects, total] = await Promise.all([
      prisma.prospect.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          campaign: {
            select: {
              id: true,
              name: true,
            },
          },
          linkedInAccount: {
            select: {
              id: true,
              profileName: true,
            },
          },
        },
      }),
      prisma.prospect.count({ where }),
    ]);

    return {
      prospects,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Get single prospect by ID
   */
  async getProspect(prospectId: string, tenantId: string) {
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
      include: {
        campaign: true,
        linkedInAccount: true,
        messages: {
          orderBy: { createdAt: 'asc' },
        },
        conversations: {
          include: {
            messages: {
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found');
    }

    // Parse connection request message from notes if it exists
    let connectionRequestMessage: string | null = null;
    if (prospect.notes) {
      try {
        const notesData = JSON.parse(prospect.notes);
        if (notesData.connectionRequestMessage) {
          connectionRequestMessage = notesData.connectionRequestMessage;
        }
      } catch {
        // Notes is not JSON, ignore
      }
    }

    return {
      ...prospect,
      connectionRequestMessage,
    };
  }

  /**
   * Create prospect manually
   */
  async createProspect(tenantId: string, linkedInAccountId: string, data: any) {
    // Verify LinkedIn account belongs to tenant
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: {
        id: linkedInAccountId,
        tenantId,
      },
    });

    if (!linkedInAccount) {
      throw new Error('LinkedIn account not found');
    }

    // Check for duplicates
    if (data.linkedInUrl) {
      const existing = await prisma.prospect.findFirst({
        where: {
          tenantId,
          linkedInUrl: data.linkedInUrl,
        },
      });

      if (existing) {
        throw new Error('Prospect with this LinkedIn URL already exists');
      }
    }

    const prospect = await prisma.prospect.create({
      data: {
        ...data,
        tenantId,
        linkedInAccountId,
        fullName: `${data.firstName} ${data.lastName}`.trim(),
        status: 'SCRAPED' as ProspectStatus,
        source: 'MANUAL',
        tags: data.tags || [],
        painPoints: [],
        interests: [],
      },
    });

    return prospect;
  }

  /**
   * Update prospect
   */
  async updateProspect(prospectId: string, tenantId: string, data: any) {
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found');
    }

    const updated = await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        ...data,
        ...(data.firstName &&
          data.lastName && {
            fullName: `${data.firstName} ${data.lastName}`.trim(),
          }),
      },
    });

    return updated;
  }

  /**
   * Delete prospect
   */
  async deleteProspect(prospectId: string, tenantId: string) {
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found');
    }

    await prisma.prospect.delete({
      where: { id: prospectId },
    });

    return { success: true, message: 'Prospect deleted' };
  }

  /**
   * Trigger AI enrichment for prospect
   */
  async enrichProspect(prospectId: string, tenantId: string) {
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found');
    }

    // Add to enrichment queue
    const job = await enrichmentQueue.add('enrich-prospect', {
      prospectId,
      tenantId,
    });

    return {
      jobId: job.id,
      prospectId,
      status: 'queued',
      message: 'Enrichment job queued',
    };
  }

  /**
   * Bulk import prospects from CSV data
   */
  async bulkImport(tenantId: string, linkedInAccountId: string, prospects: any[]) {
    const results = {
      created: 0,
      failed: 0,
      errors: [] as any[],
    };

    for (const prospectData of prospects) {
      try {
        await this.createProspect(tenantId, linkedInAccountId, prospectData);
        results.created++;
      } catch (error: any) {
        results.failed++;
        results.errors.push({
          prospect: prospectData,
          error: error.message,
        });
      }
    }

    return results;
  }

  /**
   * Get prospect statistics
   */
  async getProspectStats(tenantId: string, campaignId?: string) {
    const where: Prisma.ProspectWhereInput = {
      tenantId,
      ...(campaignId && { campaignId }),
    };

    const [total, byStatus, recentActivity] = await Promise.all([
      prisma.prospect.count({ where }),
      prisma.prospect.groupBy({
        by: ['status'],
        where,
        _count: true,
      }),
      prisma.prospect.findMany({
        where: {
          ...where,
          OR: [
            { connectionAcceptedAt: { not: null } },
            { repliedAt: { not: null } },
            { lastMessageAt: { not: null } },
          ],
        },
        orderBy: { updatedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          fullName: true,
          status: true,
          connectionAcceptedAt: true,
          repliedAt: true,
          lastMessageAt: true,
        },
      }),
    ]);

    const statusCounts = byStatus.reduce((acc, item) => {
      acc[item.status] = item._count;
      return acc;
    }, {} as Record<string, number>);

    return {
      total,
      byStatus: statusCounts,
      recentActivity,
    };
  }
}

export const prospectService = new ProspectService();
