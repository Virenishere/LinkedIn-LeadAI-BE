import { Router } from 'express';
import { adminController } from './admin.controller.js';
import { authMiddleware } from '../../../middlewares/auth.middleware.js';
import { allowRoles } from '../../../middlewares/rbac.middleware.js';

const router = Router();

// PUBLIC ROUTES
router.post('/register', (req, res) => adminController.register(req, res));
router.post('/login', (req, res) => adminController.login(req, res));

// PROTECTED ADMIN ROUTES
router.get('/dashboard', authMiddleware(true), allowRoles('ADMIN'), (req, res) => {
  res.json({ message: 'Welcome Admin', admin: req.user });
});

export default router;
