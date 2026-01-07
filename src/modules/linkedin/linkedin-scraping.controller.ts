import { Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
import { linkedInSalesNavScraper } from './linkedin-scraper.service.js';

export class LinkedInScrapingController {
  /* ================= SETUP ================= */
  async setupSession(req: AuthRequest, res: Response) {
    try {
      const { accountId } = req.body;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'accountId is required',
        });
      }

      await linkedInSalesNavScraper.setupSession(accountId);

      return res.json({
        success: true,
        message: 'LinkedIn Sales Navigator cookies saved successfully',
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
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

      const results = await linkedInSalesNavScraper.scrape({
        tenantId: user.tenantId,
        accountId,
        keywords,
        limit: limit || 25,
      });

      return res.json({
        success: true,
        total: results.length,
        data: results,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= STATUS ================= */
  async getStatus(req: AuthRequest, res: Response) {
    const cookies = await prisma.linkedInCookies.findMany({
      where: { isActive: true },
      select: { linkedInAccountId: true },
    });

    return res.json({
      success: true,
      configured: cookies.length > 0,
      configuredAccounts: cookies.map((c) => c.linkedInAccountId),
      method: 'Sales Navigator',
      mode: 'XHR Interception',
      cost: 'FREE',
    });
  }
}

export const linkedInScrapingController = new LinkedInScrapingController();
