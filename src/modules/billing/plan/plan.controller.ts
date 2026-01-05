// src/modules/billing/plan/plan.controller.ts
import { Request, Response } from 'express';
import { planService } from './plan.service.js';

export class PlanController {
  /* ===============================
     PUBLIC
  =============================== */
  async getActivePlans(req: Request, res: Response) {
    try {
      const plans = await planService.getActivePlans();
      res.json({ success: true, data: plans });
    } catch (error: any) {
      console.error('Error in getActivePlans:', error);
      res.status(500).json({
        success: false,
        message: error.message || 'Failed to fetch plans',
        error: error.message,
      });
    }
  }

  /* ===============================
     ADMIN
  =============================== */
  async getAllPlans(req: Request, res: Response) {
    const plans = await planService.getAllPlans();
    res.json({ success: true, data: plans });
  }

  async createPlan(req: Request, res: Response) {
    const plan = await planService.createPlan(req.body);
    res.json({ success: true, data: plan });
  }

  async updatePlan(req: Request, res: Response) {
    const { id } = req.params;
    const plan = await planService.updatePlan(id, req.body);
    res.json({ success: true, data: plan });
  }

  async deletePlan(req: Request, res: Response) {
    const { id } = req.params;
    await planService.deletePlan(id);
    res.json({ success: true });
  }
}

export const planController = new PlanController();
