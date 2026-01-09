import { Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
import { linkedInSalesNavScraper, checkBrowserAvailability } from './linkedin-scraper.service.js';

export class LinkedInScrapingController {
  /* ================= SETUP ================= */
  async setupSession(req: AuthRequest, res: Response) {
    try {
      const user = req.user;
      const { accountId } = req.body;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'accountId is required',
        });
      }

      // Check if browser automation is available first
      const browserCheck = await checkBrowserAvailability();
      if (!browserCheck.available) {
        return res.status(503).json({
          success: false,
          message: browserCheck.error || 'Browser automation is not available on this server',
          browserUnavailable: true,
          suggestion: 'Please use API Search instead of Scraper Search, or contact support.',
        });
      }

      // Resolve the correct LinkedIn Account ID
      // The frontend may send either the internal ID or the Unipile ID
      let resolvedAccountId = accountId;
      
      // Check if accountId is a UUID format
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId);
      
      if (!isUUID && user?.tenantId) {
        // Look up the internal ID from Unipile ID
        const linkedInAccount = await prisma.linkedInAccount.findFirst({
          where: {
            OR: [
              { unipileId: accountId },
              { id: accountId },
            ],
            tenantId: user.tenantId,
          },
        });

        if (linkedInAccount) {
          resolvedAccountId = linkedInAccount.id;
          console.log(`🔄 Resolved Unipile ID ${accountId} → Internal ID ${resolvedAccountId}`);
        }
      }

      await linkedInSalesNavScraper.setupSession(resolvedAccountId);

      return res.json({
        success: true,
        message: 'LinkedIn Sales Navigator cookies saved successfully',
      });
    } catch (err: any) {
      // Check if this is a browser availability error
      const isBrowserError = err.message.includes('Browser automation') || 
                            err.message.includes('Playwright') ||
                            err.message.includes('Executable');
      
      return res.status(isBrowserError ? 503 : 500).json({
        success: false,
        message: err.message,
        browserUnavailable: isBrowserError,
        suggestion: isBrowserError 
          ? 'Please use API Search instead of Scraper Search, or contact support.'
          : undefined,
      });
    }
  }

  /* ================= SCRAPE ================= */
  async scrapeSalesNav(req: AuthRequest, res: Response) {
    try {
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { keywords, limit, accountId } = req.body;

      if (!keywords || !accountId) {
        return res.status(400).json({
          success: false,
          message: 'keywords and accountId are required',
        });
      }

      // Resolve the correct LinkedIn Account ID
      // The frontend may send either the internal ID or the Unipile ID
      let resolvedAccountId = accountId;
      
      // Check if accountId is a Unipile ID (not a UUID format)
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId);
      
      if (!isUUID) {
        // Look up the internal ID from Unipile ID
        const linkedInAccount = await prisma.linkedInAccount.findFirst({
          where: {
            OR: [
              { unipileId: accountId },
              { id: accountId },
            ],
            tenantId: user.tenantId,
          },
        });

        if (!linkedInAccount) {
          return res.status(404).json({
            success: false,
            message: `LinkedIn account not found for ID: ${accountId}`,
          });
        }

        resolvedAccountId = linkedInAccount.id;
        console.log(`🔄 Resolved Unipile ID ${accountId} → Internal ID ${resolvedAccountId}`);
      }

      const results = await linkedInSalesNavScraper.scrape({
        tenantId: user.tenantId,
        accountId: resolvedAccountId,
        keywords,
        limit: limit || 25,
      });

      return res.json({
        success: true,
        total: results.length,
        data: results,
      });
    } catch (err: any) {
      console.error('❌ Scrape error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= STATUS ================= */
  async getStatus(req: AuthRequest, res: Response) {
    const user = req.user;
    
    // Check browser availability
    const browserCheck = await checkBrowserAvailability();
    
    const cookies = await prisma.linkedInCookies.findMany({
      where: { isActive: true },
      select: { linkedInAccountId: true },
    });

    // Get the internal account IDs from cookies
    const internalAccountIds = cookies.map((c) => c.linkedInAccountId);
    
    // Also look up the Unipile IDs for these accounts (for frontend compatibility)
    let configuredAccounts: string[] = internalAccountIds;
    
    if (internalAccountIds.length > 0) {
      const linkedInAccounts = await prisma.linkedInAccount.findMany({
        where: {
          id: { in: internalAccountIds },
          ...(user?.tenantId ? { tenantId: user.tenantId } : {}),
        },
        select: { id: true, unipileId: true },
      });
      
      // Return both internal IDs and Unipile IDs for compatibility
      configuredAccounts = [
        ...internalAccountIds,
        ...linkedInAccounts.map((a) => a.unipileId).filter(Boolean),
      ];
    }

    return res.json({
      success: true,
      configured: cookies.length > 0,
      configuredAccounts: [...new Set(configuredAccounts)], // Remove duplicates
      method: 'Sales Navigator',
      mode: 'XHR Interception',
      cost: 'FREE',
      // Browser availability info
      browserAvailable: browserCheck.available,
      browserError: browserCheck.error,
      suggestion: !browserCheck.available 
        ? 'Browser-based scraping is not available. Please use API Search instead.'
        : undefined,
    });
  }
}

export const linkedInScrapingController = new LinkedInScrapingController();
