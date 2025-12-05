import { Router } from 'express';
import { userController } from './user.controller.js';

const router = Router();

// Signup flow
router.get('/success', (req, res) => userController.sendSignupLink(req, res));
router.post('/complete-signup', (req, res) => userController.completeSignup(req, res));

// Login + refresh + logout
router.post('/login', (req, res) => userController.login(req, res));
router.post('/refresh', (req, res) => userController.refresh(req, res));
router.post('/logout', (req, res) => userController.logout(req, res));

export default router;
