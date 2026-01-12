// src/modules/billing/plan/plan.service.ts
import { prisma } from '../../../db/prisma/client.js';
import { SubscriptionPlan } from '../../../generated/prisma/index.js';

export class PlanService {
  /* ===============================
     PUBLIC – ACTIVE PLANS
  =============================== */
  async getActivePlans() {
    if (!prisma) {
      throw new Error('Prisma client is not initialized');
    }
    if (!prisma.plan) {
      throw new Error(
        'Prisma Plan model is not available. Please run "npx prisma generate" to regenerate the Prisma client.',
      );
    }
    return prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { price: 'asc' },
    });
  }

  /* ===============================
     ADMIN – ALL PLANS
  =============================== */
  async getAllPlans() {
    return prisma.plan.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  async createPlan(data: {
    key: SubscriptionPlan;
    name: string;
    price: number;
    currency?: string;
    connections: number;
    messages: number;
    isPopular?: boolean;
    isActive?: boolean;
  }) {
    return prisma.plan.upsert({
      where: {
        key: data.key, // ✅ UNIQUE FIELD
      },
      update: {
        name: data.name,
        price: data.price,
        currency: data.currency ?? 'USD',
        connections: data.connections,
        messages: data.messages,
        isPopular: data.isPopular ?? false,
        isActive: data.isActive ?? true,
      },
      create: {
        key: data.key,
        name: data.name,
        price: data.price,
        currency: data.currency ?? 'USD',
        connections: data.connections,
        messages: data.messages,
        isPopular: data.isPopular ?? false,
        isActive: data.isActive ?? true,
      },
    });
  }

  async updatePlan(id: string, data: any) {
    return prisma.plan.update({
      where: { id },
      data,
    });
  }

  async deletePlan(id: string) {
    return prisma.plan.delete({
      where: { id },
    });
  }
}

export const planService = new PlanService();
