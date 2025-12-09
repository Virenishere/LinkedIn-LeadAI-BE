import { prisma } from '../../db/prisma/client.js';
import type { SubscriptionStatus } from '../../types/prisma.js';

/**
 * Tenant Service
 * Handles tenant management operations
 */

class TenantService {
  /**
   * Get tenant by ID
   */
  async getTenant(tenantId: string) {
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        users: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            role: true,
            createdAt: true,
          },
        },
        linkedInAccounts: {
          select: {
            id: true,
            profileName: true,
            isActive: true,
            status: true,
            lastSyncAt: true,
          },
        },
        usageLogs: {
          where: {
            month: new Date().toISOString().slice(0, 7),
          },
        },
      },
    });

    if (!tenant) {
      throw new Error('Tenant not found');
    }

    return tenant;
  }

  /**
   * Update tenant settings
   */
  async updateTenant(tenantId: string, data: any) {
    const tenant = await prisma.tenant.update({
      where: { id: tenantId },
      data,
    });

    return tenant;
  }

  /**
   * Get tenant usage
   */
  async getTenantUsage(tenantId: string) {
    const currentMonth = new Date().toISOString().slice(0, 7);

    const usageLogs = await prisma.usageLog.findMany({
      where: {
        tenantId,
        month: currentMonth,
      },
    });

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        monthlyConnectionLimit: true,
        monthlyMessageLimit: true,
      },
    });

    const usage = usageLogs.reduce((acc, log) => {
      acc[log.resourceType] = log.count;
      return acc;
    }, {} as Record<string, number>);

    return {
      month: currentMonth,
      usage: {
        connections: usage.CONNECTION || 0,
        messages: usage.MESSAGE || 0,
        aiRequests: usage.AI_REQUEST || 0,
      },
      limits: {
        connections: tenant?.monthlyConnectionLimit || 0,
        messages: tenant?.monthlyMessageLimit || 0,
      },
      percentageUsed: {
        connections: tenant?.monthlyConnectionLimit
          ? ((usage.CONNECTION || 0) / tenant.monthlyConnectionLimit) * 100
          : 0,
        messages: tenant?.monthlyMessageLimit
          ? ((usage.MESSAGE || 0) / tenant.monthlyMessageLimit) * 100
          : 0,
      },
    };
  }

  /**
   * Update tenant limits
   */
  async updateLimits(tenantId: string, limits: {
    monthlyConnectionLimit?: number;
    monthlyMessageLimit?: number;
  }) {
    const tenant = await prisma.tenant.update({
      where: { id: tenantId },
      data: limits,
    });

    return tenant;
  }
}

export const tenantService = new TenantService();
