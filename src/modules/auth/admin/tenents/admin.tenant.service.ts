import { prisma } from '../../../../db/prisma/client.js';

export class AdminTenantService {
  async getAllTenants() {
    return prisma.tenant.findMany({
      include: {
        users: {
          select: {
            id: true,
            email: true,
            role: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateTenant(
    tenantId: string,
    data: {
      subscriptionTier?: string;
      subscriptionStatus?: string;
      monthlyConnectionLimit?: number;
      monthlyMessageLimit?: number;
    },
  ) {
    return prisma.tenant.update({
      where: { id: tenantId },
      data,
    });
  }

  async suspendTenant(tenantId: string) {
    return prisma.tenant.update({
      where: { id: tenantId },
      data: { subscriptionStatus: 'SUSPENDED' },
    });
  }
}

export const adminTenantService = new AdminTenantService();
