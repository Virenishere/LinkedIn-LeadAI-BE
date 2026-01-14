import { Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
import { catchupFetchService } from './catchup-fetch.service.js';
import { linkedinService } from './linkedin.service.js';

export class CatchupController {
  private setNoCache(res: Response) {
    // Prevent browser/proxy caching (avoids confusing 304s during debugging)
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }

  /* ================= FETCH CATCHUP DATA ================= */
  async scrapeCatchup(req: AuthRequest, res: Response) {
    try {
      this.setNoCache(res);
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { accountId } = req.body;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'accountId is required',
          help: 'Provide the LinkedIn account ID from GET /api/v1/unipile/linkedin/accounts',
        });
      }

      // Resolve the correct LinkedIn Account ID
      let resolvedAccountId = accountId;
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId);

      if (!isUUID) {
        const linkedInAccount = await prisma.linkedInAccount.findFirst({
          where: {
            OR: [{ unipileId: accountId }, { id: accountId }],
            tenantId: user.tenantId,
          },
        });

        if (!linkedInAccount) {
          // Check if there are any accounts for this tenant
          const anyAccounts = await prisma.linkedInAccount.findMany({
            where: { tenantId: user.tenantId },
            select: { id: true, profileName: true, unipileId: true },
          });

          return res.status(404).json({
            success: false,
            message: `LinkedIn account not found for ID: ${accountId}`,
            help: anyAccounts.length > 0
              ? {
                  message: 'Available accounts for your tenant:',
                  accounts: anyAccounts.map((a) => ({
                    id: a.id,
                    profileName: a.profileName,
                    unipileId: a.unipileId,
                  })),
                  setupEndpoint: 'POST /api/v1/unipile/linkedin/sales/setup',
                }
              : {
                  message: 'No LinkedIn accounts found. Please connect a LinkedIn account first.',
                },
          });
        }

        resolvedAccountId = linkedInAccount.id;
      } else {
        // Verify the account exists and belongs to this tenant
        const account = await prisma.linkedInAccount.findFirst({
          where: {
            id: resolvedAccountId,
            tenantId: user.tenantId,
          },
        });

        if (!account) {
          return res.status(404).json({
            success: false,
            message: `LinkedIn account not found or does not belong to your tenant`,
            accountId: resolvedAccountId,
          });
        }
      }

      // Verify account has Unipile ID (required for API access)
      const accountWithUnipile = await prisma.linkedInAccount.findFirst({
        where: { id: resolvedAccountId, tenantId: user.tenantId },
        select: { id: true, unipileId: true, isActive: true },
      });

      if (!accountWithUnipile?.unipileId) {
        return res.status(400).json({
          success: false,
          message: 'LinkedIn account does not have Unipile ID configured',
          accountId: resolvedAccountId,
          help: 'The account must be connected via Unipile to use the API. Please reconnect the account.',
        });
      }

      if (!accountWithUnipile.isActive) {
        return res.status(400).json({
          success: false,
          message: 'LinkedIn account is not active',
          accountId: resolvedAccountId,
        });
      }

      console.log(`✅ Account ${resolvedAccountId} found with Unipile ID, proceeding with fetch from LinkedIn API...`);

      // Use fetch service instead of scraper
      const anniversaries = await catchupFetchService.fetchCatchup({
        tenantId: user.tenantId,
        accountId: resolvedAccountId,
      });

      return res.json({
        success: true,
        total: anniversaries.length,
        data: anniversaries,
        message: 'Catchup data fetched from LinkedIn API successfully. Anniversaries sorted by date (latest first).',
      });
    } catch (err: any) {
      console.error('❌ Catchup fetch error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= GET ANNIVERSARIES ================= */
  async getAnniversaries(req: AuthRequest, res: Response) {
    try {
      this.setNoCache(res);
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { sector, upcoming, limit, offset, accountId } = req.query;

      const where: any = {
        tenantId: user.tenantId,
      };

      // Optional: filter by LinkedIn account (useful when multiple accounts are connected)
      if (accountId) {
        const accountIdStr = String(accountId);
        const isUUID =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            accountIdStr,
          );

        const linkedInAccount = await prisma.linkedInAccount.findFirst({
          where: {
            tenantId: user.tenantId,
            OR: isUUID ? [{ id: accountIdStr }] : [{ unipileId: accountIdStr }, { id: accountIdStr }],
          },
          select: { id: true },
        });

        if (linkedInAccount?.id) {
          where.linkedInAccountId = linkedInAccount.id;
        }
      }

      // Filter by sector if provided
      if (sector && sector !== 'all') {
        where.sector = sector;
      }

      // Filter for upcoming anniversaries (next 30 days) - only if explicitly requested
      // Note: We don't filter out old anniversaries by default so users can wish them too
      if (upcoming === 'true') {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const nextMonth = new Date();
        nextMonth.setDate(today.getDate() + 30);
        nextMonth.setHours(23, 59, 59, 999);

        where.anniversaryDate = {
          gte: today,
          lte: nextMonth,
        };
      }
      // If upcoming is not 'true', we return ALL anniversaries (past and future) sorted by date

      // Sort by anniversary date descending (latest first), then by createdAt descending for same dates
      const anniversaries = await prisma.catchupAnniversary.findMany({
        where,
        orderBy: [
          { anniversaryDate: 'desc' },
          { createdAt: 'desc' },
        ],
        take: limit ? parseInt(limit as string) : 1000, // Increased limit to show more anniversaries
        skip: offset ? parseInt(offset as string) : 0,
      });

      // Get unique sectors for filtering
      const sectorsWhere: any = { tenantId: user.tenantId };
      if (where.linkedInAccountId) {
        sectorsWhere.linkedInAccountId = where.linkedInAccountId;
      }
      const sectors = await prisma.catchupAnniversary.findMany({
        where: sectorsWhere,
        select: { sector: true },
        distinct: ['sector'],
      });

      return res.json({
        success: true,
        total: anniversaries.length,
        sectors: sectors.map((s) => s.sector).filter(Boolean),
        data: anniversaries,
        message: 'Anniversaries sorted by date (latest first). All anniversaries are included - past and future.',
      });
    } catch (err: any) {
      console.error('❌ Get anniversaries error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= WISH ANNIVERSARY ================= */
  async wishAnniversary(req: AuthRequest, res: Response) {
    try {
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { anniversaryId, message, accountId } = req.body;

      if (!anniversaryId || !message || !accountId) {
        return res.status(400).json({
          success: false,
          message: 'anniversaryId, message, and accountId are required',
        });
      }

      // Get the anniversary
      const anniversary = await prisma.catchupAnniversary.findFirst({
        where: {
          id: anniversaryId,
          tenantId: user.tenantId,
        },
      });

      if (!anniversary) {
        return res.status(404).json({
          success: false,
          message: 'Anniversary not found',
        });
      }

      // Resolve account ID
      let resolvedAccountId = accountId;
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId);

      if (!isUUID) {
        const linkedInAccount = await prisma.linkedInAccount.findFirst({
          where: {
            OR: [{ unipileId: accountId }, { id: accountId }],
            tenantId: user.tenantId,
          },
        });

        if (linkedInAccount) {
          resolvedAccountId = linkedInAccount.id;
        }
      }

      // Send message via LinkedIn API/Unipile
      try {
        // Get LinkedIn profile ID from anniversary
        const linkedInProfileId = anniversary.linkedInId || anniversary.linkedInUrl?.split('/in/')[1]?.split('/')[0];
        
        if (!linkedInProfileId) {
          return res.status(400).json({
            success: false,
            message: 'LinkedIn profile ID not found for this anniversary',
          });
        }

        // Send message via LinkedIn service
        await linkedinService.sendMessageToConnectedUser({
          tenantId: user.tenantId,
          linkedinProfileId: linkedInProfileId,
          message: message,
        });

        // Update anniversary with wish status
        const updated = await prisma.catchupAnniversary.update({
          where: { id: anniversaryId },
          data: {
            wishedAt: new Date(),
            wishMessage: message,
            wishStatus: 'SENT',
          },
        });

        return res.json({
          success: true,
          message: 'Wish sent successfully',
          data: updated,
        });
      } catch (sendError: any) {
        console.error('❌ Error sending wish message:', sendError);
        
        // Update status to failed
        await prisma.catchupAnniversary.update({
          where: { id: anniversaryId },
          data: {
            wishStatus: 'FAILED',
          },
        });

        return res.status(500).json({
          success: false,
          message: `Failed to send wish: ${sendError.message}`,
        });
      }
    } catch (err: any) {
      console.error('❌ Wish anniversary error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }

  /* ================= GET STATS ================= */
  async getStats(req: AuthRequest, res: Response) {
    try {
      this.setNoCache(res);
      const user = req.user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { accountId } = req.query;

      const baseWhere: any = { tenantId: user.tenantId };

      if (accountId) {
        const accountIdStr = String(accountId);
        const isUUID =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            accountIdStr,
          );

        const linkedInAccount = await prisma.linkedInAccount.findFirst({
          where: {
            tenantId: user.tenantId,
            OR: isUUID ? [{ id: accountIdStr }] : [{ unipileId: accountIdStr }, { id: accountIdStr }],
          },
          select: { id: true },
        });

        if (linkedInAccount?.id) {
          baseWhere.linkedInAccountId = linkedInAccount.id;
        }
      }

      const today = new Date();
      const nextMonth = new Date();
      nextMonth.setDate(today.getDate() + 30);

      const [total, upcoming, wished, bySector] = await Promise.all([
        prisma.catchupAnniversary.count({
          where: baseWhere,
        }),
        prisma.catchupAnniversary.count({
          where: {
            ...baseWhere,
            anniversaryDate: {
              gte: today,
              lte: nextMonth,
            },
          },
        }),
        prisma.catchupAnniversary.count({
          where: {
            ...baseWhere,
            wishStatus: 'SENT',
          },
        }),
        prisma.catchupAnniversary.groupBy({
          by: ['sector'],
          where: baseWhere,
          _count: true,
        }),
      ]);

      return res.json({
        success: true,
        data: {
          total,
          upcoming,
          wished,
          bySector: bySector.map((s) => ({
            sector: s.sector || 'Unknown',
            count: s._count,
          })),
        },
      });
    } catch (err: any) {
      console.error('❌ Get stats error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }
}

export const catchupController = new CatchupController();
