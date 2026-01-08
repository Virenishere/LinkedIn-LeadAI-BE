import { prisma } from '../../../../db/prisma/client.js';
import { SubscriptionStatus, SubscriptionPlan } from '../../../../generated/prisma/index.js';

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
      subscriptionTier?: SubscriptionPlan;
      subscriptionStatus?: SubscriptionStatus;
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
      data: { subscriptionStatus: SubscriptionStatus.CANCELED },
    });
  }
}

export const adminTenantService = new AdminTenantService();
