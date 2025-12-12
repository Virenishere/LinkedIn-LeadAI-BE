import { Router } from 'express';
import { Request, Response } from 'express';
import * as unipileController from './unipile.controller.js';
import * as stripeController from './stripe.controller.js';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';

const router = Router();

/**
 * POST /api/v1/webhooks/unipile
 * Unipile webhook endpoint (no auth required - called by Unipile)
 */
router.post('/unipile', unipileController.handleUnipileWebhook);

/**
 * POST /api/v1/webhooks/stripe
 * Stripe webhook endpoint (no auth required - called by Stripe)
 */
router.post('/stripe', stripeController.handleStripeWebhook);

/**
 * GET /api/v1/webhooks/events
 * Get all webhook events with filtering and pagination
 * Requires authentication
 * 
 * Query parameters:
 * - source: Filter by source (UNIPILE, STRIPE)
 * - type: Filter by event type (e.g., MESSAGE_RECEIVED, CONNECTION_ACCEPTED)
 * - processed: Filter by processed status (true/false)
 * - limit: Number of results (default: 100, max: 1000)
 * - offset: Pagination offset (default: 0)
 * - startDate: Filter by start date (ISO 8601)
 * - endDate: Filter by end date (ISO 8601)
 */
router.get('/events', authenticateToken, async (req: Request, res: Response) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 100, 1000);
    const offset = parseInt(req.query.offset as string) || 0;
    const source = req.query.source as string | undefined;
    const type = req.query.type as string | undefined;
    const processed = req.query.processed as string | undefined;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;

    const where: any = {};

    if (source) {
      where.source = source.toUpperCase();
    }

    if (type) {
      where.type = type;
    }

    if (processed !== undefined) {
      where.processed = processed === 'true';
    }

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) {
        where.createdAt.gte = new Date(startDate);
      }
      if (endDate) {
        where.createdAt.lte = new Date(endDate);
      }
    }

    // Get total count for pagination
    const total = await prisma.webhookEvent.count({ where });

    // Get webhooks
    const webhooks = await prisma.webhookEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset,
      select: {
        id: true,
        source: true,
        type: true,
        payload: true,
        processed: true,
        processedAt: true,
        errorMessage: true,
        createdAt: true,
      },
    });

    res.json({
      success: true,
      data: {
        webhooks,
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + limit < total,
        },
      },
    });
  } catch (error: any) {
    console.error('[Webhook Events] Error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/v1/webhooks/unipile
 * Get all Unipile webhook events (convenience endpoint)
 * Requires authentication
 * 
 * Query parameters:
 * - type: Filter by event type
 * - processed: Filter by processed status
 * - limit: Number of results (default: 100, max: 1000)
 * - offset: Pagination offset (default: 0)
 */
router.get('/unipile', authenticateToken, async (req: Request, res: Response) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 100, 1000);
    const offset = parseInt(req.query.offset as string) || 0;
    const type = req.query.type as string | undefined;
    const processed = req.query.processed as string | undefined;

    const where: any = {
      source: 'UNIPILE',
    };

    if (type) {
      where.type = type;
    }

    if (processed !== undefined) {
      where.processed = processed === 'true';
    }

    // Get total count
    const total = await prisma.webhookEvent.count({ where });

    // Get webhooks
    const webhooks = await prisma.webhookEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset,
      select: {
        id: true,
        source: true,
        type: true,
        payload: true,
        processed: true,
        processedAt: true,
        errorMessage: true,
        createdAt: true,
      },
    });

    res.json({
      success: true,
      data: {
        webhooks,
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + limit < total,
        },
      },
    });
  } catch (error: any) {
    console.error('[Unipile Webhooks] Error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/v1/webhooks/debug
 * Debug endpoint to view recent webhook events (for testing)
 * Requires authentication
 * @deprecated Use /webhooks/events or /webhooks/unipile instead
 */
router.get('/debug', authenticateToken, async (req: Request, res: Response) => {
  try {
    const limit = parseInt(req.query.limit as string) || 10;
    const source = req.query.source as string | undefined;

    const where: any = {};
    if (source) {
      where.source = source.toUpperCase();
    }

    const webhooks = await prisma.webhookEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        source: true,
        type: true,
        payload: true,
        processed: true,
        processedAt: true,
        errorMessage: true,
        createdAt: true,
      },
    });

    res.json({
      success: true,
      count: webhooks.length,
      webhooks,
    });
  } catch (error: any) {
    console.error('[Webhook Debug] Error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

export default router;
