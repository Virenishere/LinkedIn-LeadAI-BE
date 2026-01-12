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

      // Support multiple ID formats: database UUID, unipileId, or LinkedIn internal ID
      let account = await prisma.linkedInAccount.findFirst({
        where: {
          id: accountId,
          tenantId: user.tenantId,
        },
      });

      // If not found by database ID, try unipileId
      if (!account) {
        account = await prisma.linkedInAccount.findFirst({
          where: {
            unipileId: accountId,
            tenantId: user.tenantId,
          },
        });
      }

      // If still not found, try LinkedIn internal ID from unipileDetails
      if (!account) {
        const allAccounts = await prisma.linkedInAccount.findMany({
          where: { tenantId: user.tenantId },
        });

        account = allAccounts.find((acc: any) => {
          const unipileDetails = acc.unipileDetails as any;
          const linkedInId = unipileDetails?.connection_params?.im?.id;
          return linkedInId === accountId;
        });
      }

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'LinkedIn account not found',
          hint: 'Use the database "id" field from GET /api/v1/unipile/linkedin/accounts',
        });
      }

      // Use the database ID for setup
      console.log('✅ Account found for setup:', {
        providedId: accountId,
        databaseId: account.id,
        profileName: account.profileName,
      });

      // Check if running in headless environment
      const isHeadless = process.env.PLAYWRIGHT_HEADLESS === 'true';
      if (isHeadless) {
        return res.status(400).json({
          success: false,
          message: 'Browser setup requires a display. Cannot run in headless mode.',
          alternatives: {
            message: 'Use the Unipile API instead (no browser setup needed):',
            endpoint: 'POST /api/v1/unipile/linkedin/search',
            note: 'This uses your existing Unipile connection and works on servers.',
          },
          setupNote:
            'If you need Playwright scraper, run setup on a machine with a display (local development).',
        });
      }

      // Start setup process
      console.log('🚀 Starting browser setup...');
      console.log('📝 Instructions:');
      console.log('   1. Browser window will open');
      console.log('   2. Log into LinkedIn manually');
      console.log('   3. Wait for redirect to feed');
      console.log('   4. Browser will navigate to Sales Navigator');
      console.log('   5. Wait 15 seconds for cookies to be saved');

      await linkedInSalesNavScraper.setupSession(account.id);

      return res.json({
        success: true,
        message: 'Sales Navigator session setup complete! Cookies saved.',
        accountId: account.id,
        profileName: account.profileName,
        nextStep: 'You can now use POST /api/v1/unipile/linkedin/sales/scrape to scrape prospects.',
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
        console.error('❌ Unauthorized: No tenantId found');
        return res.status(401).json({
          success: false,
          message: 'Authentication required',
        });
      }

      const { keywords, limit, accountId } = req.body;

      console.log('📝 Scrape request:', {
        tenantId: user.tenantId,
        accountId,
        keywords,
        limit,
      });

      if (!keywords || !accountId) {
        return res.status(400).json({
          success: false,
          message: 'keywords and accountId are required',
        });
      }

      // Verify the account belongs to this tenant
      // Support multiple ID formats: database UUID, unipileId, or LinkedIn internal ID
      let account = await prisma.linkedInAccount.findFirst({
        where: {
          id: accountId,
          tenantId: user.tenantId,
        },
      });

      // If not found by database ID, try unipileId
      if (!account) {
        account = await prisma.linkedInAccount.findFirst({
          where: {
            unipileId: accountId,
            tenantId: user.tenantId,
          },
        });
      }

      // If still not found, try LinkedIn internal ID from unipileDetails
      // Note: This requires checking the JSON field, which is less efficient
      if (!account) {
        const allAccounts = await prisma.linkedInAccount.findMany({
          where: { tenantId: user.tenantId },
        });

        account = allAccounts.find((acc: any) => {
          const unipileDetails = acc.unipileDetails as any;
          const linkedInId = unipileDetails?.connection_params?.im?.id;
          return linkedInId === accountId;
        });
      }

      if (!account) {
        console.error('❌ Account not found:', {
          accountId,
          tenantId: user.tenantId,
          message: 'Tried: database id, unipileId, and LinkedIn internal ID',
        });
        return res.status(404).json({
          success: false,
          message: 'LinkedIn account not found or does not belong to your tenant',
          hint: 'Use the database "id" field from GET /api/v1/unipile/linkedin/accounts (e.g., "299c1566-5719-4b93-93d3-ed3e39d45dd1")',
        });
      }

      // Use the database ID for all subsequent operations
      const dbAccountId = account.id;
      console.log('✅ Account found:', {
        providedId: accountId,
        databaseId: dbAccountId,
        profileName: account.profileName,
      });

      // Check if cookies exist for this account (use database ID)
      const cookieExists = await prisma.linkedInCookies.findFirst({
        where: { linkedInAccountId: dbAccountId, isActive: true },
      });

      if (!cookieExists) {
        // Check if account has Unipile access (alternative method)
        const hasUnipileAccess = account.unipileId && account.status === 'OK';
        const hasSalesNav = (
          (account as any).unipileDetails as any
        )?.connection_params?.im?.premiumFeatures?.includes('sales_navigator');

        return res.status(400).json({
          success: false,
          message: 'No active browser session found for this account.',
          setupRequired: true,
          accountId: dbAccountId,
          alternatives: hasUnipileAccess
            ? {
                message:
                  'You have Unipile API access! Consider using the Unipile search API instead:',
                endpoint: 'POST /api/v1/unipile/linkedin/search',
                note: 'This uses your existing Unipile connection and does not require browser setup.',
                hasSalesNavigator: hasSalesNav || false,
              }
            : null,
          setupInstructions: {
            endpoint: 'POST /api/v1/unipile/linkedin/sales/setup',
            steps: [
              '1. Call the setup endpoint with your accountId',
              '2. A browser window will open',
              '3. Manually log into LinkedIn',
              '4. Navigate to Sales Navigator',
              '5. Wait for cookies to be saved',
              '6. Then try scraping again',
            ],
            note: 'Setup is required only once per account, or when cookies expire.',
          },
        });
      }

      const data = await linkedInSalesNavScraper.scrape({
        tenantId: user.tenantId,
        accountId: dbAccountId, // Use database ID for scraping
        keywords,
        limit: limit || 25,
      });

      console.log(`✅ Scraping completed: ${data.length} prospects found`);

      return res.json({
        success: true,
        total: data.length,
        data,
      });
    } catch (err: any) {
      console.error('❌ Scraping error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
        error: err.stack,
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
