import { Router, Request, Response } from 'express';
import { authenticateToken, AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
import { pushToClient, broadcastToAll } from '../sse/sse.manager.js';

const router = Router();

/**
 * GET /api/v1/webhooks/unipile
 * Fetch webhooks for authenticated user's tenant
 * ✅ NOW FILTERS BY TENANT
 */
router.get('/unipile', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(400).json({
        success: false,
        error: 'Tenant ID not found for user',
      });
    }

    console.log('📥 Fetching webhooks for user:', userId, 'tenant:', tenantId);

    const limit = Math.min(parseInt(req.query.limit as string) || 100, 1000);
    const offset = parseInt(req.query.offset as string) || 0;
    const type = req.query.type as string | undefined;
    const processed = req.query.processed as string | undefined;

    // ✅ FIXED: Build where clause with tenant filtering
    const where: any = {
      source: 'UNIPILE',
    };

    // Filter by tenant - find all LinkedIn accounts for this tenant
    const linkedInAccounts = await prisma.linkedInAccount.findMany({
      where: { tenantId },
      select: { unipileId: true },
    });

    const accountIds = linkedInAccounts.map((acc) => acc.unipileId).filter(Boolean);

    if (accountIds.length === 0) {
      console.log('⚠️ No LinkedIn accounts found for tenant:', tenantId);
      return res.json({
        success: true,
        data: {
          webhooks: [],
          pagination: {
            total: 0,
            limit,
            offset,
            hasMore: false,
          },
        },
      });
    }

    // ✅ Filter webhooks by account_ids that belong to this tenant
    where.OR = accountIds.map((accountId) => ({
      payload: {
        path: ['account_id'],
        equals: accountId,
      },
    }));

    if (type) {
      where.type = type;
    }

    if (processed !== undefined) {
      where.processed = processed === 'true';
    }

    // Get total count
    const total = await prisma.webhookEvent.count({ where });

    // Fetch webhooks
    const webhooks = await prisma.webhookEvent.findMany({
      where,
      orderBy: {
        createdAt: 'desc',
      },
      take: limit,
      skip: offset,
    });

    console.log(`✅ Found ${webhooks.length} webhooks for tenant ${tenantId}`);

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
    console.error('❌ Error fetching webhooks:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch webhooks',
      details: error.message,
    });
  }
});

/**
 * POST /api/v1/webhooks/unipile
 * Receive webhook from Unipile
 * ✅ NOW PUSHES TO CORRECT TENANT USERS ONLY
 */
router.post('/unipile', async (req: Request, res: Response) => {
  try {
    const webhookData = req.body;

    console.log('📥 Received Unipile webhook:', {
      event: webhookData.event,
      account_id: webhookData.account_id,
      chat_id: webhookData.chat_id,
      message_preview: webhookData.message?.substring(0, 50),
      timestamp: webhookData.timestamp,
    });

    // Save webhook to database
    const savedWebhook = await prisma.webhookEvent.create({
      data: {
        source: 'UNIPILE',
        type: webhookData.event || 'message',
        payload: webhookData,
        processed: false,
      },
    });

    console.log('💾 Webhook saved to DB:', savedWebhook.id);

    // ✅ FIXED: Push to specific tenant users ONLY
    const accountId = webhookData.account_id;

    if (accountId) {
      const linkedInAccount = await prisma.linkedInAccount.findUnique({
        where: {
          unipileId: accountId,
        },
        include: {
          tenant: {
            include: {
              users: true,
            },
          },
        },
      });

      if (linkedInAccount && linkedInAccount.tenant.users.length > 0) {
        console.log(
          `📤 Pushing to ${linkedInAccount.tenant.users.length} users in tenant ${linkedInAccount.tenantId}`,
        );

        // Push to all users in this tenant
        linkedInAccount.tenant.users.forEach((user) => {
          const pushed = pushToClient(user.id, {
            type: 'new_message',
            webhook: savedWebhook,
          });

          if (pushed) {
            console.log(`✅ Pushed to user ${user.id} (${user.email}) via SSE`);
          } else {
            console.log(`⚠️ User ${user.id} not connected to SSE`);
          }
        });
      } else {
        console.log(`⚠️ No linked account found for account_id: ${accountId}`);
        // Don't broadcast to all - just log and continue
      }
    } else {
      console.log('⚠️ No account_id in webhook, cannot route to specific tenant');
    }

    res.status(200).json({
      success: true,
      webhookId: savedWebhook.id,
    });
  } catch (error: any) {
    console.error('❌ Webhook processing error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to process webhook',
      details: error.message,
    });
  }
});

/**
 * PATCH /api/v1/webhooks/unipile/:id/processed
 * Mark webhook as processed
 */
router.patch(
  '/unipile/:id/processed',
  authenticateToken,
  async (req: AuthRequest, res: Response) => {
    try {
      const { id } = req.params;

      const updated = await prisma.webhookEvent.update({
        where: { id },
        data: {
          processed: true,
          processedAt: new Date(),
        },
      });

      res.json({
        success: true,
        data: updated,
      });
    } catch (error: any) {
      console.error('❌ Error updating webhook:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update webhook',
        details: error.message,
      });
    }
  },
);

/**
 * DELETE /api/v1/webhooks/unipile/cleanup
 * Clean up old processed webhooks
 */
router.delete('/unipile/cleanup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (req.user?.role !== 'OWNER' && req.user?.role !== 'ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'Admin access required',
      });
    }

    const daysAgo = parseInt(req.query.days as string) || 30;
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysAgo);

    const result = await prisma.webhookEvent.deleteMany({
      where: {
        createdAt: {
          lt: cutoffDate,
        },
        processed: true,
      },
    });

    console.log(`🗑️ Cleaned up ${result.count} webhooks older than ${daysAgo} days`);

    res.json({
      success: true,
      deletedCount: result.count,
      cutoffDate: cutoffDate.toISOString(),
    });
  } catch (error: any) {
    console.error('❌ Error cleaning up webhooks:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to cleanup webhooks',
      details: error.message,
    });
  }
});

export default router;
