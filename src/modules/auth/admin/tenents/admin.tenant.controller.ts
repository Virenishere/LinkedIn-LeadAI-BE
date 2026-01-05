import { Request, Response } from 'express';
import { adminTenantService } from './admin.tenant.service.js';

export class AdminTenantController {
  async getAllTenants(req: Request, res: Response) {
    const tenants = await adminTenantService.getAllTenants();
    res.json({ success: true, data: tenants });
  }

  async updateTenant(req: Request, res: Response) {
    const { tenantId } = req.params;
    const tenant = await adminTenantService.updateTenant(tenantId, req.body);
    res.json({ success: true, data: tenant });
  }

  async suspendTenant(req: Request, res: Response) {
    const { tenantId } = req.params;
    const tenant = await adminTenantService.suspendTenant(tenantId);
    res.json({ success: true, data: tenant });
  }
}

export const adminTenantController = new AdminTenantController();
