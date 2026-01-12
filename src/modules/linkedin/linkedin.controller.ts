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

      const typeParam = (req.query.type as string) || 'create';
      const type = (typeParam === 'reconnect' ? 'reconnect' : 'create') as 'create' | 'reconnect';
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

      // ✅ CRITICAL: Check if user already has a LinkedIn account connected
      const existingAccounts = await prisma.linkedInAccount.findMany({
        where: {
          tenantId,
          isActive: true,
        },
      });

      console.log('[generateAuthLinkGet] Existing accounts check:', {
        tenantId,
        existingCount: existingAccounts.length,
      });

      // If user is trying to create but already has an account, block it
      if (type === 'create' && existingAccounts.length > 0) {
        console.log(
          '[generateAuthLinkGet] ❌ Blocked: User already has LinkedIn account connected',
        );
        return res.status(400).json({
          success: false,
          message:
            'LinkedIn account already connected. Please disconnect the existing account first or use reconnect to refresh the session.',
          alreadyConnected: true,
          existingAccounts: existingAccounts.map((a) => ({
            id: a.id,
            unipileId: a.unipileId,
            profileName: a.profileName,
            status: a.status,
          })),
        });
      }

      // If reconnect type, ensure accountId is provided
      if (type === 'reconnect' && !accountId) {
        return res.status(400).json({
          success: false,
          message: 'Account ID is required for reconnect',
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

  /**
   * 🔔 Unipile LinkedIn Account Events
   * POST /api/v1/unipile/linkedin/account-events
   */
  async accountEvents(req: Request, res: Response) {
    try {
      const event = req.body;

      if (!event || !event.account_id) {
        return res.status(200).json({
          success: false,
          received: true,
          message: 'Invalid account event payload',
        });
      }

      console.log('🔔 [LinkedIn Account Event]', {
        event: event.event,
        accountId: event.account_id,
      });

      // Store raw event
      await prisma.webhookEvent.create({
        data: {
          source: 'UNIPILE',
          type: event.event || 'account_event',
          payload: event,
          processed: false,
        },
      });

      return res.status(200).json({
        success: true,
        received: true,
      });
    } catch (error: any) {
      console.error('❌ accountEvents error:', error);
      return res.status(200).json({
        success: false,
        received: true,
      });
    }
  }

  /**
   * 📜 Get Comprehensive Invitation History
   * GET /api/v1/unipile/linkedin/invitations/history
   */
  async getInvitationHistory(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user || !user.tenantId) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
      }

      const { accountId, limit, includeAccepted } = req.query;

      console.log('[getInvitationHistory] Fetching invitation history:', {
        userId: user.id,
        tenantId: user.tenantId,
        accountId,
        limit,
        includeAccepted,
      });

      const result = await linkedinService.getInvitationHistory({
        tenantId: user.tenantId,
        accountId: accountId as string | undefined,
        limit: limit ? parseInt(limit as string, 10) : 50,
        includeAccepted: includeAccepted !== 'false',
      });

      return res.json({ success: true, data: result });
    } catch (error: any) {
      console.error('❌ getInvitationHistory error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to get invitation history',
      });
    }
  }

  /**
   * 👤 Get LinkedIn Followers
   * GET /api/v1/unipile/linkedin/followers
   */
  async getFollowers(req: Request, res: Response) {
    try {
      // Log incoming request for debugging
      console.log('[getFollowers] Incoming request:', {
        method: req.method,
        url: req.url,
        query: req.query,
        hasAuthHeader: !!req.headers.authorization,
        origin: req.headers.origin,
        userAgent: req.headers['user-agent'],
      });

      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        console.error('[getFollowers] Unauthorized:', {
          hasUser: !!user,
          hasTenantId: !!user?.tenantId,
        });
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - Missing user or tenantId',
        });
      }

      const { accountId, cursor, limit } = req.query;

      console.log('[getFollowers] Fetching followers:', {
        userId: user.id,
        tenantId: user.tenantId,
        accountId,
        cursor,
        limit,
      });

      const result = await linkedinService.getFollowers({
        tenantId: user.tenantId,
        accountId: accountId as string | undefined,
        cursor: cursor as string | undefined,
        limit: limit ? parseInt(limit as string, 10) : 20,
      });

      // Endpoint not available → graceful success
      if (result.available === false) {
        return res.status(200).json({
          success: true,
          data: {
            total: 0,
            followers: [],
          },
          available: false,
          message: result.message,
        });
      }

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('❌ getFollowers error:', {
        message: error.message,
        status: error.response?.status,
        data: error.response?.data,
      });

      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to fetch followers',
      });
    }
  }

  /**
   * 🔍 Search LinkedIn / Sales Navigator Leads
   * POST /api/v1/unipile/linkedin/search
   * 
   * Body params:
   * - keywords: Search keywords (required if no searchUrl)
   * - location: Location filter
   * - industry: Industry filter  
   * - company_size: Company size filter
   * - limit: Number of results (default: 25)
   * - offset: Pagination offset
   * - searchUrl: Direct Sales Navigator URL (e.g., saved search URL)
   * - cursor: Pagination cursor from previous response
   */
  async searchLeads(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - Please login first',
        });
      }

      if (!user.tenantId) {
        return res.status(400).json({
          success: false,
          message: 'Tenant not found for user',
        });
      }

      const { keywords, location, industry, company_size, limit, offset, searchUrl, cursor } = req.body || {};

      // ✅ Guard: at least one search input required
      // searchUrl is also valid as the only input (for saved searches)
      if (!keywords && !location && !industry && !company_size && !searchUrl) {
        return res.status(400).json({
          success: false,
          message: 'At least one search filter or searchUrl is required',
        });
      }

      console.log('[searchLeads] Incoming request:', {
        userId: user.id,
        tenantId: user.tenantId,
        keywords,
        location,
        industry,
        company_size,
        searchUrl: searchUrl ? '(provided)' : undefined,
        cursor: cursor ? '(provided)' : undefined,
        limit,
      });

      // ✅ Delegate logic to service (same pattern as auth, invite, message)
      const searchResult = await linkedinService.searchLeads({
        tenantId: user.tenantId,
        keywords,
        location,
        industry,
        company_size,
        limit: limit ?? 25,
        offset: offset ?? 0,
        searchUrl,  // Direct Sales Nav URL (like n8n workflow)
        cursor,     // Pagination cursor
      });

      console.log('[searchLeads] Results received:', {
        success: searchResult.success,
        total: searchResult.total,
        resultsCount: Array.isArray(searchResult.results) ? searchResult.results.length : 0,
        hasCursor: !!searchResult.cursor,
      });

      return res.status(200).json({
        success: true,
        data: searchResult,
      });
    } catch (error: any) {
      console.error('❌ [searchLeads] Error:', {
        message: error.message,
        stack: error.stack,
      });

      // Provide more helpful error messages
      let errorMessage = error.message || 'LinkedIn lead search failed';

      if (error.message?.includes('404')) {
        errorMessage =
          'Search endpoint not found (404). ' +
          'The Unipile API endpoints may have changed or Sales Navigator search is not available. ' +
          'Please check your Unipile API configuration or contact Unipile support.';
      } else if (error.message?.includes('All search endpoints')) {
        errorMessage = error.message;
      }

      return res.status(500).json({
        success: false,
        message: errorMessage,
        error: error.message, // Include original error for debugging
      });
    }
  }

  /**
   * 👥 Get Mutual LinkedIn Connections (Friends)
   * GET /api/v1/unipile/linkedin/friends
   */
  // In linkedin.controller.ts - Updated getMutualConnections method

  /**
   * 👥 Get LinkedIn Connections
   * GET /api/v1/unipile/linkedin/connections
   * Returns empty result gracefully if endpoint is not available
   */
  async getMutualConnections(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      console.log('[getMutualConnections] Fetching connections for user:', {
        userId: user.id,
        tenantId: user.tenantId,
      });

      const data = await linkedinService.getMutualConnections({
        tenantId: user.tenantId,
      });

      // If endpoint is not available, return success with empty data and message
      if (data.available === false) {
        console.log('[getMutualConnections] ⚠️ Endpoint not available, returning empty result:', {
          total: data.total,
          message: data.message,
        });

        return res.status(200).json({
          success: true,
          data: {
            total: data.total,
            connections: data.connections,
          },
          message: data.message,
          available: false,
        });
      }

      console.log('[getMutualConnections] ✅ Success:', {
        total: data.total,
      });

      return res.status(200).json({
        success: true,
        data,
      });
    } catch (error: any) {
      console.error('❌ getMutualConnections error:', {
        message: error.message,
        status: error.response?.status,
        data: error.response?.data,
      });

      // Return a more user-friendly error
      const statusCode = error.response?.status === 422 ? 400 : 500;

      return res.status(statusCode).json({
        success: false,
        message: error.message || 'Failed to fetch LinkedIn connections',
        hint:
          error.response?.status === 422
            ? 'This feature requires LinkedIn Premium or Sales Navigator subscription'
            : undefined,
      });
    }
  }

  async sendInvitation(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user || !user.tenantId) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
      }

      const { linkedinProfileId, message } = req.body;

      if (!linkedinProfileId) {
        return res.status(400).json({
          success: false,
          message: 'linkedinProfileId is required',
        });
      }

      const result = await linkedinService.sendInvitation({
        tenantId: user.tenantId,
        linkedinProfileId,
        message,
      });

      return res.json({ success: true, data: result });
    } catch (error: any) {
      console.error('❌ sendInvitation error:', error);
      console.error('❌ sendInvitation error stack:', error.stack);

      // Extract error message
      let errorMessage = 'Invitation failed';
      if (error.message) {
        errorMessage = error.message;
      } else if (error.response?.data?.detail) {
        errorMessage = error.response.data.detail;
      } else if (error.response?.data?.message) {
        errorMessage = error.response.data.message;
      } else if (typeof error === 'string') {
        errorMessage = error;
      }

      return res.status(500).json({
        success: false,
        message: errorMessage,
        error:
          process.env.NODE_ENV === 'development'
            ? {
                stack: error.stack,
                name: error.name,
                response: error.response?.data,
              }
            : undefined,
      });
    }
  }

  async getSentInvitations(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user || !user.tenantId) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
      }

      const { accountId, cursor, limit } = req.query;

      const result = await linkedinService.getSentInvitations({
        tenantId: user.tenantId,
        accountId: accountId as string | undefined,
        cursor: cursor as string | undefined,
        limit: limit ? parseInt(limit as string, 10) : undefined,
      });

      return res.json({ success: true, data: result });
    } catch (error: any) {
      console.error('❌ getSentInvitations error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to get sent invitations',
      });
    }
  }

  async sendMessage(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user || !user.tenantId) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
      }

      // Support multiple parameter formats for backward compatibility
      // Format 1: { conversationId, text } (old format - backward compatibility)
      // Format 2: { messageId, message } (primary format)
      const { conversationId, messageId, text, message } = req.body;

      // Determine which format is being used - messageId is primary
      const finalMessageId = messageId || conversationId;
      const finalMessage = message || text;

      if (!finalMessageId || !finalMessage) {
        return res.status(400).json({
          success: false,
          message: 'messageId (or conversationId for backward compatibility) and message (or text) are required',
        });
      }

      // Use the same messagesService that /api/v1/messages/send uses
      // This ensures consistency across both endpoints
      const { messagesService } = await import('../messages/message.service.js');
      
      const result = await messagesService.sendMessage({
        tenantId: user.tenantId,
        messageId: finalMessageId,
        message: finalMessage,
      });

      return res.json({ success: true, data: result });
    } catch (error: any) {
      console.error('❌ sendMessage error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Message failed',
      });
    }
  }

  /**
   * 📥 GET LinkedIn Connection Requests
   * GET /api/v1/unipile/linkedin/connection-requests
   */
  async getConnectionRequests(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      // Get LinkedIn accounts for tenant
      const accounts = await prisma.linkedInAccount.findMany({
        where: { tenantId: user.tenantId },
        select: { unipileId: true },
      });

      const accountIds = accounts.map((a) => a.unipileId).filter(Boolean);

      if (accountIds.length === 0) {
        return res.json({
          success: true,
          data: [],
        });
      }

      const events = await prisma.webhookEvent.findMany({
        where: {
          source: 'UNIPILE',
          payload: {
            path: ['event'],
            equals: 'connection_request_received',
          },
          OR: accountIds.map((id) => ({
            payload: {
              path: ['account_id'],
              equals: id,
            },
          })),
        },
        orderBy: { createdAt: 'desc' },
      });

      const data = events.map((e) => {
        const p: any = e.payload;
        return {
          id: e.id,
          from: {
            name: p.from?.name,
            headline: p.from?.headline,
            profileUrl: p.from?.profile_url,
          },
          receivedAt: e.createdAt,
          processed: e.processed,
        };
      });

      return res.json({
        success: true,
        data,
      });
    } catch (error: any) {
      console.error('❌ getConnectionRequests error:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to fetch connection requests',
      });
    }
  }

  /**
   * GET /api/v1/unipile/linkedin/salesnav/status
   * Check if user has Sales Navigator enabled
   */
  async checkSalesNavigatorStatus(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const accountId = req.query.accountId as string | undefined;

      // Get LinkedIn accounts
      const accounts = accountId
        ? await prisma.linkedInAccount.findMany({
            where: {
              id: accountId,
              ...(user.tenantId ? { tenantId: user.tenantId } : {}),
            },
          })
        : await linkedinService.getUserLinkedInAccounts(
            user.id,
            user.isAdmin || false,
            user.tenantId || null,
          );

      // Check if any account has Sales Navigator
      const salesNavAccount = accounts.find((acc) => acc.accountType === 'SALES_NAVIGATOR');

      return res.status(200).json({
        success: true,
        data: {
          hasSalesNavigator: !!salesNavAccount,
          accountId: salesNavAccount?.id || null,
          accountType: salesNavAccount?.accountType || null,
          accounts: accounts.map((acc) => ({
            id: acc.id,
            accountType: acc.accountType,
            profileName: acc.profileName,
            isActive: acc.isActive,
          })),
        },
      });
    } catch (error: any) {
      console.error('[checkSalesNavigatorStatus] Error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to check Sales Navigator status',
      });
    }
  }

  async getAccounts(req: Request, res: Response) {
    try {
      // Log incoming request for debugging
      console.log('[getAccounts] Incoming request:', {
        method: req.method,
        url: req.url,
        query: req.query,
        hasAuthHeader: !!req.headers.authorization,
        origin: req.headers.origin,
        userAgent: req.headers['user-agent'],
      });

      const user = (req as AuthRequest).user;

      if (!user) {
        console.error('[getAccounts] Unauthorized: No user in request');
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - No authentication token provided',
        });
      }

      // Check if client wants detailed accounts (with Unipile data)
      const includeDetails = req.query.details === 'true' || req.query.details === '1';

      console.log(
        `[getAccounts] Fetching accounts for user ${user.id} (isAdmin: ${user.isAdmin || false}, tenantId: ${user.tenantId}), includeDetails: ${includeDetails}`,
      );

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

      // Log account types for debugging
      console.log(
        `[getAccounts] Account types found:`,
        accounts.map((a: any) => ({
          id: a.id,
          profileName: a.profileName,
          accountType: a.accountType,
          hasUnipileId: !!a.unipileId,
          hasUnipileDetails: !!(a as any).unipileDetails,
          premiumFeatures: (a as any).unipileDetails?.connection_params?.im?.premiumFeatures,
        })),
      );

      console.log(`[getAccounts] Returning ${accounts.length} accounts for user ${user.id}`);

      // DEBUG: If no accounts found, also return debug info
      if (accounts.length === 0) {
        const { prisma } = await import('../../db/prisma/client.js');

        // Check if tenant exists
        const tenant = await prisma.tenant.findUnique({
          where: { id: user.tenantId || '' },
          select: { id: true, name: true, slug: true },
        });

        const allAccounts = await prisma.linkedInAccount.findMany({
          select: {
            id: true,
            unipileId: true,
            tenantId: true,
            profileName: true,
            createdAt: true,
          },
          take: 20,
          orderBy: { createdAt: 'desc' },
        });

        // Get all tenants for debugging
        const allTenants = await prisma.tenant.findMany({
          select: { id: true, name: true, slug: true },
          take: 10,
        });

        console.log(`[getAccounts] DEBUG: Found ${allAccounts.length} total accounts in database`);
        console.log(`[getAccounts] DEBUG: User's tenantId: ${user.tenantId}`);
        console.log(`[getAccounts] DEBUG: Tenant exists: ${tenant ? 'YES' : 'NO'}`);
        if (tenant) {
          console.log(`[getAccounts] DEBUG: Tenant name: ${tenant.name}, slug: ${tenant.slug}`);
        }
        console.log(
          `[getAccounts] DEBUG: All accounts tenantIds:`,
          allAccounts.map((a) => a.tenantId),
        );
        console.log(
          `[getAccounts] DEBUG: Available tenants:`,
          allTenants.map((t) => ({ id: t.id, name: t.name })),
        );

        // Get full tenant information
        const fullTenantInfo = tenant
          ? await prisma.tenant.findUnique({
              where: { id: user.tenantId || '' },
              select: {
                id: true,
                name: true,
                slug: true,
                subscriptionStatus: true,
                subscriptionTier: true,
                monthlyConnectionLimit: true,
                monthlyMessageLimit: true,
                createdAt: true,
                trialEndsAt: true,
              },
            })
          : null;

        return res.status(200).json({
          success: true,
          data: [],
          tenant: fullTenantInfo,
          meta: {
            totalAccounts: 0,
            tenantId: user.tenantId,
            isAdmin: user.isAdmin || false,
            tenantExists: !!tenant,
          },
          debug: {
            userTenantId: user.tenantId,
            isAdmin: user.isAdmin || false,
            tenantExists: !!tenant,
            tenant: tenant ? { id: tenant.id, name: tenant.name, slug: tenant.slug } : null,
            totalAccountsInDb: allAccounts.length,
            accounts: allAccounts,
            availableTenants: allTenants.map((t) => ({ id: t.id, name: t.name, slug: t.slug })),
            message: tenant
              ? 'No accounts found for this tenant. Try syncing accounts from Unipile using the sync button.'
              : `Tenant ${user.tenantId} does not exist in database. Please check your tenant configuration.`,
          },
        });
      }

      return res.status(200).json({
        success: true,
        data: accounts,
      });
    } catch (error: any) {
      console.error('[getAccounts] Error fetching accounts:', {
        error: error.message,
        stack: error.stack,
        user: (req as AuthRequest).user?.id,
      });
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
   * POST /api/v1/unipile/linkedin/accounts/sync
   * Manually sync all Unipile accounts to database
   * Fetches all accounts from Unipile and creates/updates them
   * Requires authentication
   */
  async syncAllAccounts(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      console.log(`[syncAllAccounts] ====== SYNC REQUEST ======`);
      console.log(`[syncAllAccounts] User:`, {
        id: user.id,
        email: user.email,
        tenantId: user.tenantId,
        isAdmin: user.isAdmin,
      });

      const result = await linkedinService.syncAllUnipileAccounts(
        user.id,
        user.isAdmin || false,
        user.tenantId,
      );

      console.log(`[syncAllAccounts] ✅ Sync complete:`, {
        created: result.created,
        updated: result.updated,
        errors: result.errors.length,
        totalAccounts: result.accounts.length,
      });

      // Fetch tenant information
      const { prisma } = await import('../../db/prisma/client.js');
      let tenantInfo = null;
      if (user.tenantId) {
        tenantInfo = await prisma.tenant.findUnique({
          where: { id: user.tenantId },
          select: {
            id: true,
            name: true,
            slug: true,
            subscriptionStatus: true,
            subscriptionTier: true,
            monthlyConnectionLimit: true,
            monthlyMessageLimit: true,
            createdAt: true,
            trialEndsAt: true,
          },
        });
      }

      return res.status(200).json({
        success: true,
        message: `Sync complete: ${result.created} created, ${result.updated} updated`,
        data: result,
        tenant: tenantInfo,
        meta: {
          totalAccounts: result.accounts.length,
          tenantId: user.tenantId,
          isAdmin: user.isAdmin || false,
        },
      });
    } catch (error: any) {
      console.error('[syncAllAccounts] ❌ Error:', error);
      console.error('[syncAllAccounts] Error stack:', error.stack);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to sync accounts',
        error:
          process.env.NODE_ENV === 'development'
            ? {
                message: error.message,
                stack: error.stack,
              }
            : undefined,
      });
    }
  }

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
      console.log('[handleSuccess] User info:', {
        id: user.id,
        email: user.email,
        tenantId: user.tenantId,
        isAdmin: user.isAdmin,
      });

      try {
        const result = await linkedinService.handleSuccessCallback(account_id, user.id);

        console.log('[handleSuccess] ✅ Success, account saved:', {
          accountId: result.account?.id,
          unipileId: result.account?.unipileId,
          tenantId: result.account?.tenantId,
          profileName: result.account?.profileName,
        });

        return res.status(200).json({
          success: true,
          data: result,
        });
      } catch (callbackError: any) {
        console.error('[handleSuccess] ❌ Error in handleSuccessCallback:', callbackError);

        // If the callback fails, try to sync all accounts as a fallback
        console.log('[handleSuccess] Attempting to sync all accounts as fallback...');
        try {
          const syncResult = await linkedinService.syncAllUnipileAccounts(
            user.id,
            user.isAdmin || false,
            user.tenantId,
          );

          if (syncResult.accounts.length > 0) {
            console.log(
              '[handleSuccess] ✅ Sync fallback successful, created:',
              syncResult.created,
            );
            return res.status(200).json({
              success: true,
              data: {
                account: syncResult.accounts[0],
                message: 'Account synced successfully via fallback',
              },
            });
          }
        } catch (syncError) {
          console.error('[handleSuccess] ❌ Sync fallback also failed:', syncError);
        }

        throw callbackError;
      }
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

      // ✅ CRITICAL: Check if user already has a LinkedIn account connected
      // This prevents duplicate Unipile account creation
      const existingAccounts = await prisma.linkedInAccount.findMany({
        where: {
          tenantId,
          isActive: true,
        },
      });

      console.log('[generateAuthLink] Existing accounts check:', {
        tenantId,
        existingCount: existingAccounts.length,
        accounts: existingAccounts.map((a) => ({
          id: a.id,
          unipileId: a.unipileId,
          profileName: a.profileName,
        })),
      });

      // If user is trying to create but already has an account, block it
      if ((!type || type === 'create') && existingAccounts.length > 0) {
        console.log('[generateAuthLink] ❌ Blocked: User already has LinkedIn account connected');
        return res.status(400).json({
          success: false,
          message:
            'LinkedIn account already connected. Please disconnect the existing account first or use reconnect to refresh the session.',
          alreadyConnected: true,
          existingAccounts: existingAccounts.map((a) => ({
            id: a.id,
            unipileId: a.unipileId,
            profileName: a.profileName,
            status: a.status,
          })),
        });
      }

      // If reconnect type, ensure accountId is provided
      if (type === 'reconnect' && !accountId) {
        return res.status(400).json({
          success: false,
          message: 'Account ID is required for reconnect',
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

      console.log('🔔 [Unipile Webhook] Received callback:', {
        status,
        account_id,
        name,
        body: JSON.stringify(req.body),
        timestamp: new Date().toISOString(),
      });

      if (!status || !account_id || !name) {
        console.error(
          '❌ [Unipile Webhook] Missing required fields. Body:',
          JSON.stringify(req.body),
        );
        return res.status(200).json({
          success: false,
          received: true,
          message: 'Missing required fields: status, account_id, or name',
        });
      }

      // name is the userId we sent when generating the auth link
      const userId = name;

      console.log('📝 [Unipile Webhook] Processing for userId:', userId);

      // Handle the callback and save to database
      try {
        const result = await linkedinService.handleAuthCallback({
          status,
          account_id,
          name: userId,
        });

        console.log('✅ [Unipile Webhook] Account saved successfully:', {
          accountId: result.account?.id,
          unipileId: result.account?.unipileId,
          tenantId: result.account?.tenantId,
          profileName: result.account?.profileName,
        });

        // Always return 200 to Unipile to acknowledge receipt
        return res.status(200).json({
          success: true,
          received: true,
          message: 'Callback received and processed successfully',
          data: result,
        });
      } catch (callbackError: any) {
        console.error('❌ [Unipile Webhook] Error in handleAuthCallback:', callbackError);
        console.error('❌ [Unipile Webhook] Error details:', {
          message: callbackError.message,
          stack: callbackError.stack,
          code: callbackError.code,
        });

        // Still return 200 to acknowledge receipt
        return res.status(200).json({
          success: false,
          received: true,
          message: `Error processing callback: ${callbackError.message}`,
          error: process.env.NODE_ENV === 'development' ? callbackError.stack : undefined,
        });
      }
    } catch (error: any) {
      console.error('❌ [Unipile Webhook] Fatal error:', error);
      console.error('❌ [Unipile Webhook] Error stack:', error.stack);

      // Still return 200 to prevent Unipile from retrying
      return res.status(200).json({
        success: false,
        received: true,
        message: error.message || 'Failed to process callback',
      });
    }
  }

  /**
   * POST /api/v1/unipile/linkedin/accounts/:accountId/disconnect
   * Disconnect (deactivate) a LinkedIn account
   * Marks the account as inactive but doesn't delete it
   */
  async disconnectAccount(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { accountId } = req.params;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'Account ID is required',
        });
      }

      console.log('[disconnectAccount] Disconnecting account:', { accountId, userId: user.id });

      // Find the account
      const account = await prisma.linkedInAccount.findUnique({
        where: { id: accountId },
        include: { tenant: true },
      });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Account not found',
        });
      }

      // Check access - user must own this account's tenant or be admin
      if (!user.isAdmin && user.tenantId && account.tenantId !== user.tenantId) {
        return res.status(403).json({
          success: false,
          message: 'Access denied',
        });
      }

      // Mark account as inactive
      const updated = await prisma.linkedInAccount.update({
        where: { id: accountId },
        data: {
          isActive: false,
          status: 'DISCONNECTED',
        },
      });

      console.log('[disconnectAccount] ✅ Account disconnected:', updated.id);

      return res.status(200).json({
        success: true,
        message: 'LinkedIn account disconnected successfully',
        data: updated,
      });
    } catch (error: any) {
      console.error('[disconnectAccount] Error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to disconnect account',
      });
    }
  }

  /**
   * POST /api/v1/unipile/linkedin/accounts/:accountId/update-type
   * Manually update account type for testing/admin purposes
   * Body: { accountType: "SALES_NAVIGATOR" | "PREMIUM" | "BASIC" }
   */
  async updateAccountType(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { accountId } = req.params;
      const { accountType } = req.body;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'Account ID is required',
        });
      }

      if (!accountType || !['SALES_NAVIGATOR', 'PREMIUM', 'BASIC'].includes(accountType)) {
        return res.status(400).json({
          success: false,
          message: 'Valid accountType is required (SALES_NAVIGATOR, PREMIUM, or BASIC)',
        });
      }

      console.log('[updateAccountType] Updating account type:', {
        accountId,
        accountType,
        userId: user.id,
      });

      // Find the account
      const account = await prisma.linkedInAccount.findUnique({
        where: { id: accountId },
      });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Account not found',
        });
      }

      // Check access - user must own this account's tenant or be admin
      if (!user.isAdmin && user.tenantId && account.tenantId !== user.tenantId) {
        return res.status(403).json({
          success: false,
          message: 'Access denied',
        });
      }

      // Update account type
      const updated = await linkedinService.updateAccountType(accountId, accountType as any);

      return res.status(200).json({
        success: true,
        message: `Account type updated to ${accountType}`,
        data: updated,
      });
    } catch (error: any) {
      console.error('[updateAccountType] Error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to update account type',
      });
    }
  }

  /**
   * POST /api/v1/unipile/linkedin/accounts/:accountId/refresh-type
   * Re-detect account type from Unipile data
   */
  async refreshAccountType(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { accountId } = req.params;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'Account ID is required',
        });
      }

      console.log('[refreshAccountType] Refreshing account type from Unipile:', {
        accountId,
        userId: user.id,
      });

      // Find the account
      const account = await prisma.linkedInAccount.findUnique({
        where: { id: accountId },
      });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Account not found',
        });
      }

      // Check access
      if (!user.isAdmin && user.tenantId && account.tenantId !== user.tenantId) {
        return res.status(403).json({
          success: false,
          message: 'Access denied',
        });
      }

      // Fetch fresh data from Unipile and re-detect
      const unipileData = await linkedinService.fetchAccountDetailsFromUnipile(account.unipileId);

      console.log('[refreshAccountType] Unipile data fetched, re-syncing account...');

      // Trigger a re-sync for this account
      const syncResult = await linkedinService.syncAllUnipileAccounts(
        user.id,
        user.isAdmin || false,
        user.tenantId,
      );

      // Get the updated account
      const updatedAccount = await prisma.linkedInAccount.findUnique({
        where: { id: accountId },
      });

      return res.status(200).json({
        success: true,
        message: 'Account type refreshed from Unipile',
        data: {
          account: updatedAccount,
          unipileData: unipileData,
          syncResult: syncResult,
        },
      });
    } catch (error: any) {
      console.error('[refreshAccountType] Error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to refresh account type',
      });
    }
  }
}

export const linkedinController = new LinkedInController();
