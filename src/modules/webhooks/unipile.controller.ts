import { Request, Response } from 'express';
import { unipileWebhookService } from './unipile.service.js';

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

    // Log full webhook payload for debugging
    console.log('[Unipile Webhook] Full payload:', JSON.stringify(event, null, 2));
    console.log('[Unipile Webhook] Received event:', {
      type: event.type,
      accountId: event.account_id,
      timestamp: new Date().toISOString(),
    });

    // Process webhook
    const result = await unipileWebhookService.handleWebhook(event);

    // Respond quickly to Unipile
    res.status(200).json({
      success: true,
      eventId: result.eventId,
      message: 'Webhook received',
    });
  } catch (error: any) {
    console.error('[Unipile Webhook] Processing error:', error);

    // Still return 200 to prevent retries for permanent failures
    res.status(200).json({
      success: false,
      error: error.message,
    });
  }
}
