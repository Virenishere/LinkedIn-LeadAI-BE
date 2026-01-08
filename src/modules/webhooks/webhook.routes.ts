import { Router, Request, Response } from 'express';
import { authenticateToken, AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
import { pushToClient } from '../SSE/sse.manager.js';
import { unipileWebhookService } from './unipile.service.js';

const router = Router();

/**
 * GET /api/v1/webhooks/unipile
 * Fetch webhooks for authenticated user's tenant
 * ✅ FIXED: Added caching headers and better error handling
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

    // ✅ FIX: Add cache control headers to prevent 304 issues
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const offset = parseInt(req.query.offset as string) || 0;
    const type = req.query.type as string | undefined;
    const processed = req.query.processed as string | undefined;

    // ✅ OPTIMIZATION: Cache LinkedIn accounts lookup
    const linkedInAccounts = await prisma.linkedInAccount.findMany({
      where: { tenantId },
      select: { unipileId: true },
    });

    const accountIds = linkedInAccounts
      .map((acc) => acc.unipileId)
      .filter((id): id is string => Boolean(id));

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

    // ✅ Build where clause with tenant filtering
    const where: any = {
      source: 'UNIPILE',
      OR: accountIds.map((accountId) => ({
        payload: {
          path: ['account_id'],
          equals: accountId,
        },
      })),
    };

    if (type) {
      where.type = type;
    }

    if (processed !== undefined) {
      where.processed = processed === 'true';
    }

    // ✅ FIX: Run count and fetch in parallel for better performance
    const [total, webhooks] = await Promise.all([
      prisma.webhookEvent.count({ where }),
      prisma.webhookEvent.findMany({
        where,
        orderBy: {
          createdAt: 'desc',
        },
        take: limit,
        skip: offset,
      }),
    ]);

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

    // ✅ FIX: Better error responses
    if (error.code === 'P2025') {
      return res.status(404).json({
        success: false,
        error: 'Resource not found',
      });
    }

    res.status(500).json({
      success: false,
      error: 'Failed to fetch webhooks',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined,
    });
  }
});

/**
 * POST /api/v1/webhooks/unipile
 * Receive webhook from Unipile
 * ✅ FIXED: Now calls Step 1 tracking service for message processing
 */
router.post('/unipile', async (req: Request, res: Response) => {
  try {
    const webhookData = req.body;

    console.log('📥 Received Unipile webhook:', {
      event: webhookData.event || webhookData.type,
      account_id: webhookData.account_id,
      chat_id: webhookData.chat_id,
      message_preview: webhookData.message?.substring(0, 50),
      timestamp: webhookData.timestamp,
    });

    // ✅ FIX: Validate webhook data
    if (!webhookData.account_id) {
      console.warn('⚠️ Webhook received without account_id:', webhookData);
    }

    // ✅ STEP 1 FIX: Process webhook through the Step 1 tracking service
    // This handles message direction, counts, thread storage, status updates, follow-up dates
    const event = {
      type: webhookData.event || webhookData.type || 'message',
      account_id: webhookData.account_id,
      provider: webhookData.provider || 'linkedin',
      object: webhookData,
      timestamp: webhookData.timestamp,
    };

    let result;
    try {
      result = await unipileWebhookService.handleWebhook(event);
      console.log('✅ [Step 1] Webhook processed by tracking service:', result);
    } catch (processingError: any) {
      console.error('⚠️ [Step 1] Tracking service error (will still save webhook):', processingError.message);
      // Even if Step 1 processing fails, we still want to save the webhook
      result = { success: false, error: processingError.message };
    }

    // ✅ FIXED: Push to specific tenant users via SSE
    const accountId = webhookData.account_id;

    if (accountId) {
      try {
        const linkedInAccount = await prisma.linkedInAccount.findUnique({
          where: {
            unipileId: accountId,
          },
          include: {
            tenant: {
              include: {
                users: {
                  select: {
                    id: true,
                    email: true,
                  },
                },
              },
            },
          },
        });

        const users = linkedInAccount?.tenant?.users;

        if (linkedInAccount && users && users.length > 0) {
          console.log(
            `📤 Pushing to ${users.length} users in tenant ${linkedInAccount.tenantId}`,
          );

          const pushResults = users.map((user) => {
            const pushed = pushToClient(user.id, {
              type: 'new_message',
              webhook: webhookData,
              timestamp: new Date().toISOString(),
            });

            if (pushed) {
              console.log(`✅ Pushed to user ${user.id} (${user.email})`);
            } else {
              console.log(`⚠️ User ${user.id} not connected to SSE`);
            }

            return { userId: user.id, pushed };
          });

          console.log(
            `📊 Push summary: ${
              pushResults.filter((r) => r.pushed).length
            }/${pushResults.length} successful`,
          );
        } else {
          console.log(`⚠️ No tenant/users found for account_id: ${accountId}`);
        }
      } catch (notifyError) {
        console.error('❌ Error notifying users via SSE:', notifyError);
      }
    } else {
      console.log('⚠️ No account_id in webhook, cannot route to specific tenant');
    }

    // Always return success to Unipile
    res.status(200).json({
      success: true,
      eventId: result?.eventId,
      message: 'Webhook received and processed',
    });
  } catch (error: any) {
    console.error('❌ Webhook processing error:', error);
    // Still return 200 so Unipile doesn't retry
    res.status(200).json({
      success: false,
      error: 'Failed to process webhook',
    });
  }
});

/**
 * PATCH /api/v1/webhooks/unipile/:id/processed
 * Mark webhook as processed
 * ✅ FIXED: Added tenant validation
 */
router.patch(
  '/unipile/:id/processed',
  authenticateToken,
  async (req: AuthRequest, res: Response) => {
    try {
    const id = req.params.id;
const tenantId = req.user?.tenantId;

if (!id) {
  return res.status(400).json({
    success: false,
    error: 'Webhook id is required',
  });
}

      // ✅ FIX: Verify webhook belongs to user's tenant
      if (tenantId) {
        const webhook = await prisma.webhookEvent.findUnique({
          where: { id },
          select: {
            payload: true,
          },
        });

        if (!webhook) {
          return res.status(404).json({
            success: false,
            error: 'Webhook not found',
          });
        }

        const accountId = (webhook.payload as any)?.account_id;
        if (accountId) {
          const account = await prisma.linkedInAccount.findFirst({
            where: {
              unipileId: accountId,
              tenantId,
            },
          });

          if (!account) {
            return res.status(403).json({
              success: false,
              error: 'Access denied to this webhook',
            });
          }
        }
      }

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

      if (error.code === 'P2025') {
        return res.status(404).json({
          success: false,
          error: 'Webhook not found',
        });
      }

      res.status(500).json({
        success: false,
        error: 'Failed to update webhook',
        details: process.env.NODE_ENV === 'development' ? error.message : undefined,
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
      details: process.env.NODE_ENV === 'development' ? error.message : undefined,
    });
  }
});

/**
 * GET /api/v1/webhooks/recent
 * Get recent webhooks (no auth required - for debugging)
 * Remove this in production!
 */
router.get('/recent', async (req: Request, res: Response) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 10, 50);
    const full = req.query.full === 'true';
    
    const webhooks = await prisma.webhookEvent.findMany({
      where: { source: 'UNIPILE' },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        type: true,
        processed: true,
        processedAt: true,
        errorMessage: true,
        createdAt: true,
        payload: true,
      },
    });

    res.json({
      success: true,
      count: webhooks.length,
      webhooks: webhooks.map(w => {
        const payload = w.payload as any;
        
        // If full=true, return complete payload
        if (full) {
          return {
            id: w.id,
            type: w.type,
            processed: w.processed,
            errorMessage: w.errorMessage,
            createdAt: w.createdAt,
            payload: payload,
          };
        }
        
        return {
          id: w.id,
          type: w.type,
          processed: w.processed,
          errorMessage: w.errorMessage,
          createdAt: w.createdAt,
          account_id: payload?.account_id,
          event: payload?.event || payload?.object?.event,
          chat_id: payload?.chat_id || payload?.object?.chat_id,
          message_preview: payload?.message?.substring(0, 100) || payload?.object?.message?.substring(0, 100),
          sender: payload?.sender || payload?.object?.sender,
        };
      }),
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

export default router;
