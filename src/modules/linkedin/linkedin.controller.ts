import { Request, Response } from 'express';
import { linkedinService } from './linkedin.service.js';
import {
  connectLinkedInSchema,
  generateAuthLinkSchema,
  reconnectAccountSchema,
  handleSuccessCallbackSchema,
} from './linkedin.validation.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';

class LinkedInController {
  /**
   * GET /api/v1/unipile/auth/linkedin
   * Generate Hosted Auth Wizard link (GET)
   */
  async generateAuthLinkGet(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - Please login first',
        });
      }

      const type = (req.query.type as string) || 'create';
      const accountId = req.query.accountId as string | undefined;

      // Admin tenant handling
      let tenantId = user.tenantId;

      if (user.isAdmin && !tenantId) {
        tenantId = await linkedinService.getOrCreateAdminTenant(user.id);
      }

      if (!tenantId) {
        return res.status(400).json({
          success: false,
          message: 'Unable to determine tenant',
        });
      }

      const result = await linkedinService.generateHostedAuthLink(
        user.id,
        tenantId,
        type,
        accountId,
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('Generate auth link (GET) error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to generate auth link',
      });
    }
  }

  async connect(req: Request, res: Response) {
    try {
      // Validate request body
      const parsed = connectLinkedInSchema.safeParse({ body: req.body });

      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      // Get user ID from request if authenticated (you may need to add auth middleware)
      const userId = (req as any).user?.id;

      // Send validated data to service
      const result = await linkedinService.connectLinkedIn(parsed.data.body, userId);

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('LinkedIn connect error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to connect LinkedIn account',
      });
    }
  }

  async webhook(req: Request, res: Response) {
    try {
      // Get signature from headers (Unipile may send this for verification)
      const signature = req.headers['x-unipile-signature'] as string;

      // For now, we'll accept the webhook and store it
      // TODO: Implement proper signature verification if Unipile provides it
      // If Unipile SDK has webhook.verify, use it:
      // const event = await unipile.webhook.verify(signature, req.body);

      // Otherwise, use the raw body
      const event = req.body;

      if (!event) {
        return res.status(400).json({
          success: false,
          message: 'Invalid webhook payload',
        });
      }

      // Handle the webhook event
      await linkedinService.handleWebhook(event);

      return res.status(200).json({
        success: true,
        message: 'Webhook processed',
      });
    } catch (error: any) {
      console.error('Webhook error:', error);
      return res.status(400).json({
        success: false,
        message: error.message || 'Invalid webhook',
      });
    }
  }

  async getAccounts(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      // Check if client wants detailed accounts (with Unipile data)
      const includeDetails = req.query.details === 'true' || req.query.details === '1';

      // For admins, get accounts from admin system tenant
      // For regular users, get accounts from their tenant
      const accounts = includeDetails
        ? await linkedinService.getUserLinkedInAccountsWithDetails(
            user.id,
            user.isAdmin || false,
            user.tenantId,
          )
        : await linkedinService.getUserLinkedInAccounts(
            user.id,
            user.isAdmin || false,
            user.tenantId,
          );

      return res.status(200).json({
        success: true,
        data: accounts,
      });
    } catch (error: any) {
      console.error('Get accounts error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to fetch LinkedIn accounts',
      });
    }
  }

  // Add this to your LinkedIn controller

  /**
   * POST /api/v1/unipile/linkedin/accounts/:unipileId/sync
   * Manually sync account data from Unipile
   * @deprecated This endpoint is not currently used
   */
  syncLinkedInAccount = async (req: AuthRequest, res: Response) => {
    try {
      const { unipileId } = req.params;
      const user = req.user;

      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      if (!unipileId) {
        return res.status(400).json({
          success: false,
          message: 'unipileId is required',
        });
      }

      // Get tenantId - admins might not have tenantId, so we need to handle that
      let tenantId: string | null = user.tenantId;
      if (user.isAdmin && !user.tenantId) {
        // For admin, get or create admin tenant
        tenantId = await linkedinService.getOrCreateAdminTenant(user.id);
      }

      if (!tenantId) {
        return res.status(400).json({
          success: false,
          message: 'Unable to determine tenant',
        });
      }

      console.log('[syncLinkedInAccount] Syncing account:', { unipileId, tenantId });

      // Fetch account details from Unipile and update in database
      const unipileDetails = await linkedinService.fetchAccountDetailsFromUnipile(unipileId);

      // Find and update the account - use tenantId instead of userId
      const account = await prisma.linkedInAccount.findFirst({
        where: {
          unipileId,
          tenantId,
        },
      });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Account not found',
        });
      }

      // Update account with latest Unipile data
      // Note: unipileDetails is not stored in the database schema, so we don't update it
      const updated = await prisma.linkedInAccount.update({
        where: { id: account.id },
        data: {
          profileName: unipileDetails?.name || unipileDetails?.profileName || account.profileName,
          profileUrl: unipileDetails?.profileUrl || unipileDetails?.url || account.profileUrl,
          avatarUrl: unipileDetails?.avatarUrl || unipileDetails?.avatar || account.avatarUrl,
          // Update lastSyncAt to track when we last synced
          lastSyncAt: new Date(),
        },
      });

      res.json({
        success: true,
        data: updated,
        unipileDetails, // Return in response but not stored in DB
        message: 'Account synced successfully',
      });
    } catch (error: unknown) {
      console.error('[syncLinkedInAccount] Error:', error);
      res.status(500).json({
        success: false,
        message: error instanceof Error ? error.message : 'Failed to sync account',
      });
    }
  };

  /**
   * GET /api/v1/unipile/linkedin/debug/:unipileId
   * Debug endpoint to see raw Unipile data (for development/testing)
   * @deprecated This endpoint is not currently used
   */
  debugUnipileAccount = async (req: Request, res: Response) => {
    try {
      const { unipileId } = req.params;

      if (!unipileId) {
        return res.status(400).json({
          success: false,
          message: 'unipileId is required',
        });
      }

      console.log('[debugUnipileAccount] Fetching debug data for:', unipileId);

      const unipileData = await linkedinService.fetchAccountDetailsFromUnipile(unipileId);

      res.json({
        success: true,
        data: {
          raw: unipileData,
          extracted: {
            // Show what we extract from the raw data
            possibleNames: [
              unipileData?.name,
              unipileData?.profileName,
              unipileData?.username,
              unipileData?.displayName,
              unipileData?.full_name,
              unipileData?.connection_params?.im?.username,
            ].filter(Boolean),
            possibleAvatars: [
              unipileData?.avatarUrl,
              unipileData?.avatar_url,
              unipileData?.avatar,
              unipileData?.picture,
              unipileData?.profile_picture,
              unipileData?.profilePicture,
              unipileData?.imageUrl,
              unipileData?.image_url,
              unipileData?.connection_params?.im?.avatar,
              unipileData?.connection_params?.im?.picture,
            ].filter(Boolean),
            possibleUrls: [
              unipileData?.profileUrl,
              unipileData?.profile_url,
              unipileData?.url,
              unipileData?.linkedin_url,
            ].filter(Boolean),
          },
        },
      });
    } catch (error: any) {
      console.error('[debugUnipileAccount] Error:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  };

  // Add these routes to your router
  // router.post('/linkedin/accounts/:unipileId/sync', authenticate, syncLinkedInAccount);
  // router.get('/linkedin/debug/:unipileId', authenticate, debugUnipileAccount);
  /**
   * Get all Unipile data for an account (for admin testing)
   * GET /api/v1/unipile/accounts/:accountId/data
   * accountId can be either database ID or unipileId
   */
  async getAccountUnipileData(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const accountId = req.params.accountId || (req.query.accountId as string);
      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'Account ID is required',
        });
      }

      console.log('[getAccountUnipileData] Fetching data for account:', accountId);

      // Try to find account by database ID first, then by unipileId
      let account = await prisma.linkedInAccount.findUnique({
        where: { id: accountId },
      });

      if (!account) {
        // Try finding by unipileId
        account = await prisma.linkedInAccount.findUnique({
          where: { unipileId: accountId },
        });
      }

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Account not found',
        });
      }

      // Check access (admin can access all, users can only access their tenant's accounts)
      if (!user.isAdmin && user.tenantId && account.tenantId !== user.tenantId) {
        return res.status(403).json({
          success: false,
          message: 'Access denied',
        });
      }

      console.log(
        '[getAccountUnipileData] Account found, fetching Unipile data for:',
        account.unipileId,
      );

      // Fetch all Unipile data
      const unipileData = await linkedinService.fetchAllUnipileData(account.unipileId);

      return res.status(200).json({
        success: true,
        data: {
          account: account,
          unipileData: unipileData,
        },
      });
    } catch (error: any) {
      console.error('[getAccountUnipileData] Error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to fetch Unipile data',
      });
    }
  }

  /**
   * Handle success callback from frontend after LinkedIn auth
   * GET /api/v1/unipile/auth/success?account_id=xxx
   * Requires authentication
   */
  async handleSuccess(req: Request, res: Response) {
    try {
      console.log('[handleSuccess] Request received:', {
        query: req.query,
        user: (req as AuthRequest).user ? 'present' : 'missing',
        authHeader: req.headers.authorization ? 'present' : 'missing',
      });

      const user = (req as AuthRequest).user;
      if (!user) {
        console.error('[handleSuccess] No user found in request');
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - Please login first',
        });
      }

      console.log('[handleSuccess] User authenticated:', {
        id: user.id,
        email: user.email,
        tenantId: user.tenantId,
        role: user.role,
      });

      const parsed = handleSuccessCallbackSchema.safeParse(req.query);
      if (!parsed.success) {
        console.error('[handleSuccess] Validation failed:', parsed.error.flatten().fieldErrors);
        return res.status(400).json({
          success: false,
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const { account_id } = parsed.data;
      console.log('[handleSuccess] Processing account_id:', account_id);

      const result = await linkedinService.handleSuccessCallback(account_id, user.id);

      console.log('[handleSuccess] Success, returning result');

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('[handleSuccess] Error:', error);
      console.error('[handleSuccess] Error stack:', error.stack);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to process LinkedIn account connection',
        error: process.env.NODE_ENV === 'development' ? error.stack : undefined,
      });
    }
  }

  /**
   * Generate Hosted Auth Wizard link for LinkedIn connection
   * POST /api/v1/unipile/auth/linkedin
   */
  async generateAuthLink(req: Request, res: Response) {
    try {
      console.log('[generateAuthLink] Request received');
      const user = (req as AuthRequest).user;
      console.log(
        '[generateAuthLink] User from request:',
        user
          ? {
              id: user.id,
              email: user.email,
              tenantId: user.tenantId,
            }
          : 'missing',
      );

      if (!user) {
        console.error('[generateAuthLink] No user found in request');
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - Please login first',
        });
      }

      const parsed = generateAuthLinkSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const { type, accountId } = parsed.data;

      // For admins, create or get a system tenant
      let tenantId = user.tenantId;

      if (user.isAdmin && !user.tenantId) {
        console.log('[generateAuthLink] Admin user detected, creating/finding system tenant');
        tenantId = await linkedinService.getOrCreateAdminTenant(user.id);
      }

      if (!tenantId) {
        return res.status(400).json({
          success: false,
          message: 'Unable to determine tenant. Please contact support.',
        });
      }

      const result = await linkedinService.generateHostedAuthLink(
        user.id,
        tenantId,
        type || 'create',
        accountId,
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('Generate auth link error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to generate auth link',
      });
    }
  }

  /**
   * Reconnect LinkedIn account using Hosted Auth Wizard
   * POST /api/v1/unipile/auth/reconnect
   */
  async reconnectAccount(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const parsed = reconnectAccountSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const { accountId } = parsed.data;

      // Verify account belongs to user's tenant
      const account = await linkedinService.getLinkedInAccount(accountId);
      if (!account || account.tenantId !== user.tenantId) {
        return res.status(404).json({
          success: false,
          message: 'Account not found',
        });
      }

      const result = await linkedinService.generateHostedAuthLink(
        user.id,
        user.tenantId,
        'reconnect',
        account.unipileId,
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('Reconnect account error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to generate reconnect link',
      });
    }
  }

  /**
   * Webhook callback from Unipile after account connection
   * POST /api/v1/unipile/auth/callback
   * This endpoint is called by Unipile automatically after user connects LinkedIn
   *
   * Receives: { status, account_id, name } where name is the userId we sent
   *
   * Flow: User connects → Unipile calls this webhook → We save to database
   */
  async authCallback(req: Request, res: Response) {
    try {
      const { status, account_id, name } = req.body;

      console.log('🔔 [Unipile Webhook] User Connected LinkedIn:', req.body);

      if (!status || !account_id || !name) {
        console.error('❌ [Unipile Webhook] Missing required fields:', req.body);
        return res.status(400).json({
          success: false,
          message: 'Missing required fields: status, account_id, or name',
        });
      }

      // name is the userId we sent when generating the auth link
      const userId = name;

      console.log('📝 [Unipile Webhook] Processing:', {
        status,
        account_id,
        userId,
        timestamp: new Date().toISOString(),
      });

      // Handle the callback and save to database
      const result = await linkedinService.handleAuthCallback({
        status,
        account_id,
        name: userId,
      });

      console.log('✅ [Unipile Webhook] Account saved to database:', {
        accountId: result.account?.id,
        unipileId: result.account?.unipileId,
      });

      // Always return 200 to Unipile to acknowledge receipt
      return res.status(200).json({
        success: true,
        received: true,
        message: 'Callback received and processed',
        data: result,
      });
    } catch (error: any) {
      console.error('❌ [Unipile Webhook] Error processing callback:', error);
      console.error('❌ [Unipile Webhook] Error stack:', error.stack);

      // Still return 200 to prevent Unipile from retrying
      // But log the error for debugging
      return res.status(200).json({
        success: false,
        received: true,
        message: error.message || 'Failed to process callback',
      });
    }
  }
}

export const linkedinController = new LinkedInController();
