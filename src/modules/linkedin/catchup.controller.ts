import { Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma, withRetry } from '../../db/prisma/client.js';
import { catchupFetchService } from './catchup-fetch.service.js';
import { catchupScraper } from './catchup-scraper.service.js';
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
        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              OR: [{ unipileId: accountId }, { id: accountId }],
              tenantId: user.tenantId,
            },
          })
        );

        if (!linkedInAccount) {
          // Check if there are any accounts for this tenant
          const anyAccounts = await withRetry(() =>
            prisma.linkedInAccount.findMany({
              where: { tenantId: user.tenantId },
              select: { id: true, profileName: true, unipileId: true },
            })
          );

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
        const account = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              id: resolvedAccountId,
              tenantId: user.tenantId,
            },
          })
        );

        if (!account) {
          return res.status(404).json({
            success: false,
            message: `LinkedIn account not found or does not belong to your tenant`,
            accountId: resolvedAccountId,
          });
        }
      }

      // Verify account has Unipile ID (required for API access)
      const accountWithUnipile = await withRetry(() =>
        prisma.linkedInAccount.findFirst({
          where: { id: resolvedAccountId, tenantId: user.tenantId },
          select: { id: true, unipileId: true, isActive: true },
        })
      );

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

      let anniversaries: any[] = [];
      let source = 'API';
      let message = '';

      // Try API fetch first
      try {
        anniversaries = await catchupFetchService.fetchCatchup({
          tenantId: user.tenantId,
          accountId: resolvedAccountId,
        });

        if (anniversaries.length > 0) {
          message = 'Catchup data fetched from LinkedIn API successfully. Anniversaries sorted by date (latest first).';
        } else {
          // API returned empty - fall back to scraper
          console.log('[Catchup] API returned empty results, falling back to scraper...');
          source = 'SCRAPER';
          try {
            anniversaries = await catchupScraper.scrapeCatchup({
              tenantId: user.tenantId,
              accountId: resolvedAccountId,
            });
            message = anniversaries.length > 0
              ? 'Catchup data scraped from LinkedIn successfully. Anniversaries sorted by date (latest first).'
              : 'No anniversaries found. There may be no anniversaries to display at this time.';
          } catch (scraperError: any) {
            console.warn('[Catchup] Scraper fallback failed:', scraperError.message);
            // If scraper also fails, return empty with helpful message
            message = 'No anniversaries found. The catchup/anniversary endpoint may not be available in your Unipile plan. ' +
              'To use the scraper fallback, ensure LinkedIn cookies are set up via POST /api/v1/unipile/linkedin/sales/setup';
          }
        }
      } catch (apiError: any) {
        // API failed completely - try scraper as fallback
        console.log('[Catchup] API fetch failed, falling back to scraper...', apiError.message);
        source = 'SCRAPER';
        try {
          anniversaries = await catchupScraper.scrapeCatchup({
            tenantId: user.tenantId,
            accountId: resolvedAccountId,
          });
          message = anniversaries.length > 0
            ? 'Catchup data scraped from LinkedIn successfully. Anniversaries sorted by date (latest first).'
            : 'No anniversaries found. There may be no anniversaries to display at this time.';
        } catch (scraperError: any) {
          console.error('[Catchup] Both API and scraper failed:', scraperError.message);
          throw new Error(
            `Failed to fetch catchup data. API error: ${apiError.message}. ` +
            `Scraper error: ${scraperError.message}. ` +
            `To use the scraper, ensure LinkedIn cookies are set up via POST /api/v1/unipile/linkedin/sales/setup`
          );
        }
      }

      return res.json({
        success: true,
        total: anniversaries.length,
        data: anniversaries,
        source,
        message,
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

        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              tenantId: user.tenantId,
              OR: isUUID ? [{ id: accountIdStr }] : [{ unipileId: accountIdStr }, { id: accountIdStr }],
            },
            select: { id: true },
          })
        );

        if (linkedInAccount?.id) {
          where.linkedInAccountId = linkedInAccount.id;
        }
      }

      // Filter by sector if provided
      if (sector && sector !== 'all') {
        where.sector = sector;
      }

      // Filter for upcoming anniversaries (next 30 days) - only if explicitly requested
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
      } else {
        // By default, only show today's anniversaries and future ones
        // This filters out old anniversaries from previous days
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        where.anniversaryDate = {
          gte: today, // Show anniversaries from today onwards (includes today and future)
        };
      }

      // Sort by anniversary date descending (latest first), then by createdAt descending for same dates
      const anniversaries = await withRetry(() => 
        prisma.catchupAnniversary.findMany({
          where,
          orderBy: [
            { anniversaryDate: 'desc' },
            { createdAt: 'desc' },
          ],
          take: limit ? parseInt(limit as string) : 1000, // Increased limit to show more anniversaries
          skip: offset ? parseInt(offset as string) : 0,
        })
      );

      // Get unique sectors for filtering
      const sectorsWhere: any = { tenantId: user.tenantId };
      if (where.linkedInAccountId) {
        sectorsWhere.linkedInAccountId = where.linkedInAccountId;
      }
      const sectors = await withRetry(() =>
        prisma.catchupAnniversary.findMany({
          where: sectorsWhere,
          select: { sector: true },
          distinct: ['sector'],
        })
      );

      const message = upcoming === 'true'
        ? 'Anniversaries sorted by date (latest first). Showing upcoming anniversaries (next 30 days).'
        : 'Anniversaries sorted by date (latest first). Showing today\'s anniversaries and future ones.';

      return res.json({
        success: true,
        total: anniversaries.length,
        sectors: sectors.map((s) => s.sector).filter(Boolean),
        data: anniversaries,
        message,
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
        const anniversary = await withRetry(() =>
          prisma.catchupAnniversary.findFirst({
            where: {
              id: anniversaryId,
              tenantId: user.tenantId,
            },
          })
        );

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
        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              OR: [{ unipileId: accountId }, { id: accountId }],
              tenantId: user.tenantId,
            },
          })
        );

        if (linkedInAccount) {
          resolvedAccountId = linkedInAccount.id;
        }
      }

      // Send message via LinkedIn API/Unipile
      try {
        // Get LinkedIn profile ID from anniversary
        let linkedInProfileId = anniversary.linkedInId || anniversary.linkedInUrl?.split('/in/')[1]?.split('/')[0];
        
        if (!linkedInProfileId) {
          return res.status(400).json({
            success: false,
            message: 'LinkedIn profile ID not found for this anniversary',
          });
        }

        // Try to find the correct attendeeId/fsd_profile ID from prospects or connections
        // This ensures we use the correct format that Unipile API accepts
        let finalProfileId = linkedInProfileId;
        
        // Check if we have a prospect with this LinkedIn ID that has attendeeId
        const prospect = await withRetry(() =>
          prisma.prospect.findFirst({
            where: {
              tenantId: user.tenantId,
              OR: [
                { linkedInId: linkedInProfileId },
                { linkedInUrl: { contains: linkedInProfileId } },
                { attendeeId: linkedInProfileId },
                { attendeeProviderId: linkedInProfileId },
              ],
            },
            select: {
              attendeeId: true,
              attendeeProviderId: true,
              linkedInId: true,
              status: true,
              connectionAcceptedAt: true,
            },
          })
        );

        if (prospect) {
          // Use attendeeId if available (most reliable format)
          if (prospect.attendeeId) {
            finalProfileId = prospect.attendeeId;
            console.log(`[Wish Anniversary] Using attendeeId from prospect: ${finalProfileId}`);
          } else if (prospect.attendeeProviderId) {
            finalProfileId = prospect.attendeeProviderId;
            console.log(`[Wish Anniversary] Using attendeeProviderId from prospect: ${finalProfileId}`);
          } else if (prospect.linkedInId && prospect.linkedInId.startsWith('AC')) {
            // fsd_profile format (starts with AC)
            finalProfileId = prospect.linkedInId;
            console.log(`[Wish Anniversary] Using fsd_profile ID from prospect: ${finalProfileId}`);
          }

          // Check if user is connected (status is CONNECTED or connectionAcceptedAt is set)
          const isConnected = prospect.status === 'CONNECTED' || prospect.connectionAcceptedAt !== null;
          if (!isConnected) {
            return res.status(400).json({
              success: false,
              message: 'Cannot send message: You are not connected with this person on LinkedIn. Please connect first before sending anniversary wishes.',
            });
          }
        } else {
          // No prospect found - try to get attendeeId from Unipile API using public identifier from URL
          const publicIdentifier = anniversary.linkedInUrl?.split('/in/')[1]?.split('/')[0] || 
                                   (anniversary.linkedInId && anniversary.linkedInId.includes('-') ? anniversary.linkedInId : null);
          
          const isNumericId = /^\d+$/.test(finalProfileId);
          const isPublicIdentifier = publicIdentifier && publicIdentifier.includes('-');

          // If we have a numeric ID or public identifier, try to get attendeeId using the public identifier
          if ((isNumericId || isPublicIdentifier) && publicIdentifier) {
            try {
              // Get active LinkedIn account
              const account = await withRetry(() =>
                prisma.linkedInAccount.findFirst({
                  where: {
                    id: resolvedAccountId,
                    tenantId: user.tenantId,
                    isActive: true,
                  },
                  select: { unipileId: true },
                })
              );

              if (account?.unipileId) {
                console.log(`[Wish Anniversary] Trying to get attendeeId using public identifier: ${publicIdentifier}`);
                
                // Try to get profile using public identifier (username) - this works better than numeric ID
                const profileData = await linkedinService.getUserProfile({
                  providerId: publicIdentifier, // Use username from URL, not numeric ID
                  accountId: account.unipileId,
                });

                if (profileData.success && profileData.profile?.attendee_id) {
                  finalProfileId = profileData.profile.attendee_id;
                  console.log(`[Wish Anniversary] ✅ Found attendeeId: ${finalProfileId}`);
                } else if (profileData.profile?.id && profileData.profile.id.startsWith('AC')) {
                  // Use fsd_profile ID if available
                  finalProfileId = profileData.profile.id;
                  console.log(`[Wish Anniversary] ✅ Found fsd_profile ID: ${finalProfileId}`);
                } else if (profileData.profile?.id && !/^\d+$/.test(profileData.profile.id)) {
                  // Use any non-numeric ID from profile
                  finalProfileId = profileData.profile.id;
                  console.log(`[Wish Anniversary] ✅ Found profile ID: ${finalProfileId}`);
                } else if (isPublicIdentifier && !profileData.success) {
                  // Public identifier and couldn't get profile
                  return res.status(400).json({
                    success: false,
                    message: 'Cannot send message: Unable to retrieve profile information.',
                    error: 'The profile could not be found or accessed via Unipile API. The profile may be locked or inaccessible.',
                    help: 'Please verify that you are connected with this person on LinkedIn and their profile is accessible.',
                  });
                }
              }
            } catch (profileError: any) {
              console.warn(`[Wish Anniversary] Failed to get profile for ${publicIdentifier}:`, profileError.message);
              // If it's a 422 error, the profile might be locked or not accessible
              if (profileError.response?.status === 422) {
                return res.status(400).json({
                  success: false,
                  message: 'Cannot send message: Profile is not accessible.',
                  error: 'The LinkedIn profile cannot be reached. The profile may be locked, private, or you may not be connected with this person.',
                  help: 'Please verify that you are connected with this person on LinkedIn and try again.',
                });
              }
              // Continue with original ID - will try to send anyway
            }
          } else if (isPublicIdentifier && !publicIdentifier) {
            // Public identifier format but no URL available
            return res.status(400).json({
              success: false,
              message: 'Cannot send message: Invalid LinkedIn profile ID format detected.',
              error: 'The profile ID appears to be a public identifier (username), which is not supported for sending messages via Unipile API.',
              help: 'To send messages, the system needs the correct LinkedIn ID format (fsd_profile ID starting with "AC", attendeeId, or member_urn). Please search for this profile using the LinkedIn search feature first to get the correct ID format, then try sending the wish again.',
            });
          }
        }

        // Send message via LinkedIn service
        await linkedinService.sendMessageToConnectedUser({
          tenantId: user.tenantId,
          linkedinProfileId: finalProfileId,
          message: message,
        });

        // Update anniversary with wish status
        const updated = await withRetry(() =>
          prisma.catchupAnniversary.update({
            where: { id: anniversaryId },
            data: {
              wishedAt: new Date(),
              wishMessage: message,
              wishStatus: 'SENT',
            },
          })
        );

        return res.json({
          success: true,
          message: 'Wish sent successfully',
          data: updated,
        });
      } catch (sendError: any) {
        console.error('❌ Error sending wish message:', sendError);
        
        // Extract more helpful error message
        let errorMessage = sendError.message || 'Failed to send wish message';
        let helpText = 'Make sure you are connected with this person on LinkedIn and their profile is accessible.';
        
        // Check for specific Unipile API errors
        if (sendError.response?.data) {
          const errorData = sendError.response.data;
          
          if (errorData.type === 'errors/invalid_recipient' || errorData.detail?.includes('Recipient cannot be reached')) {
            // Check if we used a public identifier
            // Get the original LinkedIn ID from anniversary since linkedInProfileId is out of scope in catch block
            const originalLinkedInId = anniversary.linkedInId || anniversary.linkedInUrl?.split('/in/')[1]?.split('/')[0] || '';
            const usedPublicId = originalLinkedInId && originalLinkedInId.includes('-') && 
                                 !originalLinkedInId.startsWith('urn:li:') && 
                                 !originalLinkedInId.startsWith('AC');
            
            if (usedPublicId) {
              errorMessage = 'Cannot send message: Invalid LinkedIn profile ID format. The profile ID appears to be a public identifier (username), which is not supported for sending messages.';
              helpText = 'The system needs the correct LinkedIn ID format (fsd_profile ID starting with "AC", attendeeId, or member_urn) to send messages. Please search for this profile using the LinkedIn search feature first to get the correct ID format, then try sending the wish again.';
            } else {
              errorMessage = 'Cannot send message: The recipient profile may be locked, invalid, or you may not be connected with this person. Please verify the connection status on LinkedIn.';
              helpText = 'Make sure you are connected with this person on LinkedIn and their profile is accessible. You may need to search for this profile first using the search feature to get the correct ID format.';
            }
          } else if (errorData.detail) {
            errorMessage = `Failed to send message: ${errorData.detail}`;
          } else if (errorData.message) {
            errorMessage = `Failed to send message: ${errorData.message}`;
          }
        }
        
        // Update status to failed
        await withRetry(() =>
          prisma.catchupAnniversary.update({
            where: { id: anniversaryId },
            data: {
              wishStatus: 'FAILED',
              wishMessage: message, // Store the message even if sending failed
            },
          })
        );

        return res.status(500).json({
          success: false,
          message: errorMessage,
          help: helpText,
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

        const linkedInAccount = await withRetry(() =>
          prisma.linkedInAccount.findFirst({
            where: {
              tenantId: user.tenantId,
              OR: isUUID ? [{ id: accountIdStr }] : [{ unipileId: accountIdStr }, { id: accountIdStr }],
            },
            select: { id: true },
          })
        );

        if (linkedInAccount?.id) {
          baseWhere.linkedInAccountId = linkedInAccount.id;
        }
      }

      const today = new Date();
      const nextMonth = new Date();
      nextMonth.setDate(today.getDate() + 30);

      const [total, upcoming, wished, bySector] = await Promise.all([
        withRetry(() => prisma.catchupAnniversary.count({
          where: baseWhere,
        })),
        withRetry(() => prisma.catchupAnniversary.count({
          where: {
            ...baseWhere,
            anniversaryDate: {
              gte: today,
              lte: nextMonth,
            },
          },
        })),
        withRetry(() => prisma.catchupAnniversary.count({
          where: {
            ...baseWhere,
            wishStatus: 'SENT',
          },
        })),
        withRetry(() => prisma.catchupAnniversary.groupBy({
          by: ['sector'],
          where: baseWhere,
          _count: true,
        })),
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
