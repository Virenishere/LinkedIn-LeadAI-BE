import { Router } from 'express';
import { startSalesNavScrape } from './scrapper.controller.js';
import { authenticateToken } from '../../middlewares/auth.middleware.js';

const router = Router();

router.post('/search', authenticateToken, startSalesNavScrape);

export default router;
