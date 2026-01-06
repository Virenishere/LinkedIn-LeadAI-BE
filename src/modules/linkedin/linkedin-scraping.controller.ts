import { Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { linkedInSalesNavScraper } from './linkedin-scraper.service.js';
import { prisma } from '../../db/prisma/client.js';

class LinkedInScrapingController {
  async setupSession(req: AuthRequest, res: Response) {
    try {
      const user = req.user;
      if (!user?.tenantId) {
        return res.status(401).json({ success: false });
      }

      const { accountId } = req.body;
      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'accountId is required',
        });
      }

      const account = await prisma.linkedInAccount.findFirst({
        where: { id: accountId, tenantId: user.tenantId },
      });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'LinkedIn account not found',
        });
      }

      await linkedInSalesNavScraper.setupSession(accountId);

      return res.json({
        success: true,
        message: 'Sales Navigator session ready',
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  async scrapeSalesNav(req: AuthRequest, res: Response) {
    try {
      const user = req.user;
      if (!user?.tenantId) {
        return res.status(401).json({ success: false });
      }

      const { keywords, limit, accountId } = req.body;

      if (!keywords || !accountId) {
        return res.status(400).json({
          success: false,
          message: 'keywords and accountId are required',
        });
      }

      const data = await linkedInSalesNavScraper.scrape({
        tenantId: user.tenantId,
        accountId,
        keywords,
        limit: limit || 25,
      });

      return res.json({
        success: true,
        total: data.length,
        data,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  async getStatus(req: AuthRequest, res: Response) {
    const cookies = await prisma.linkedInCookies.findMany({
      where: { isActive: true },
      select: { linkedInAccountId: true },
    });

    return res.json({
      success: true,
      method: 'Sales Navigator',
      configuredAccounts: cookies.map((c) => c.linkedInAccountId),
      configured: cookies.length > 0,
      mode: 'XHR / GraphQL',
      cost: 'FREE',
    });
  }
}

export const linkedInScrapingController = new LinkedInScrapingController();
