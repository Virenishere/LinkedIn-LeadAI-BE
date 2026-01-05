import { Router } from 'express';
import { userController } from './user.controller.js';
import { authMiddleware } from '../../../middlewares/auth.middleware.js';
import { allowRoles } from '../../../middlewares/rbac.middleware.js';

const router = Router();

// PUBLIC ROUTES
router.get('/signup', (req, res) => userController.sendSignupLink(req, res));
router.post('/complete-signup', (req, res) => userController.completeSignup(req, res));
router.post('/login', (req, res) => userController.login(req, res));
router.post('/refresh', (req, res) => userController.refresh(req, res));
// GET ALL USERS (ADMIN ONLY)
router.get('/', (req, res) => userController.getAllUsers(req, res));

// PROTECTED USER ROUTES
router.post(
  '/logout',
  authMiddleware(true), // must be logged in
  allowRoles('USER', 'ADMIN'),
  (req, res) => userController.logout(req, res),
);

router.get('/plan', authMiddleware(true), (req, res) => userController.getPlan(req, res));

// Example protected endpoint: user profile
router.get('/profile', authMiddleware(true), allowRoles('USER', 'ADMIN'), (req, res) =>
  res.json({ user: req.user }),
);

export default router;
