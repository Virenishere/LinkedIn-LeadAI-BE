import { Router } from 'express';
import { adminTenantController } from './admin.tenant.controller.js';
import { authMiddleware } from '../../../../middlewares/auth.middleware.js';
import { allowRoles } from '../../../../middlewares/rbac.middleware.js';

const router = Router();

router.use(authMiddleware(true), allowRoles('ADMIN'));

router.get('/', (req, res) => adminTenantController.getAllTenants(req, res));

router.patch('/:tenantId', (req, res) => adminTenantController.updateTenant(req, res));

router.patch('/:tenantId/suspend', (req, res) => adminTenantController.suspendTenant(req, res));

export default router;
