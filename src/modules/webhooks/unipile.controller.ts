import { Request, Response } from 'express';
import { unipileWebhookService } from './unipile.service.js';
import { pushToClient } from '../SSE/sse.manager.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

/**
 * Unipile Webhook Controller
 * Handles incoming webhooks from Unipile
 */

/**
 * POST /api/v1/webhooks/unipile
 * Handle Unipile webhook events
 */
export async function handleUnipileWebhook(req: Request, res: Response) {
  try {
    const event = req.body;

    /* ================= LOGGING ================= */

    console.log('[Unipile Webhook] Full payload:', JSON.stringify(event, null, 2));

    console.log('[Unipile Webhook] Received event:', {
      type: event?.type,
      accountId: event?.account_id,
      timestamp: new Date().toISOString(),
    });

    /* ================= PROCESS WEBHOOK ================= */

    const result = await unipileWebhookService.handleWebhook(event);

    /* ================= PUSH TO SSE ================= */
    /**
     * account_id is the best key to map user → SSE connection
     * Make sure frontend connects using same account_id
     */

    if (event?.account_id) {
      pushToClient(event.account_id, {
        id: result.eventId,
        source: 'UNIPILE',
        type: event.type,
        payload: event,
        createdAt: new Date().toISOString(),
      });
    } else {
      console.warn('[Unipile Webhook] No account_id found, skipping SSE push');
    }

    /* ================= RESPONSE ================= */

    res.status(200).json({
      success: true,
      eventId: result.eventId,
      message: 'Webhook received',
    });
  } catch (error: any) {
    console.error('[Unipile Webhook] Processing error:', error);

    /**
     * IMPORTANT:
     * Still return 200 so Unipile doesn't retry endlessly
     */
    res.status(200).json({
      success: false,
      error: error?.message || 'Webhook processing failed',
    });
  }
}

// export const getUnipileWebhooks = async (req: AuthRequest, res: Response) => {
//   try {
//     const tenantId = req.user?.tenantId;

//     if (!tenantId) {
//       return res.status(401).json({
//         success: false,
//         error: 'Tenant not found',
//       });
//     }

//     const limit = Math.min(Number(req.query.limit) || 100, 500);

//     const webhooks = await prisma.WebhookService.findMany({
//       where: { tenantId },
//       orderBy: { createdAt: 'desc' },
//       take: limit,
//     });

//     return res.status(200).json({
//       success: true,
//       data: { webhooks },
//     });
//   } catch (error) {
//     console.error('❌ Webhook fetch error:', error);

//     return res.status(500).json({
//       success: false,
//       error: error.message || 'Failed to fetch webhooks',
//     });
//   }
// };
