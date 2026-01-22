import { Request, Response } from 'express';
import { prisma } from '../../db/prisma/client.js';

interface AuthRequest extends Omit<Request, 'user'> {
  user?: {
    id: string;
    tenantId: string;
    role?: string;
    email?: string;
    isAdmin?: boolean;
  };
}

export async function getProspects(req: Request, res: Response) {
  const tenantId = (req as any).user.tenantId;

  const prospects = await prisma.prospect.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
  });

  res.json({
    success: true,
    data: prospects,
  });
}

/**
 * GET /api/v1/prospects/tracking
 * Get prospects with Step 1 tracking data (message counts, thread, follow-up dates)
 * This endpoint is specifically for verifying the Step 1 implementation
 * 
 * Query params:
 * - accountId: Filter by specific LinkedIn account
 * - activeOnly: If true, only show prospects with messages or specific activity
 */
export async function getProspectsWithTracking(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const { accountId, activeOnly } = req.query;
    let tenantId = authReq.user?.tenantId;

    // Fallback: Get from user table
    if (!tenantId && authReq.user?.id) {
      const user = await prisma.user.findUnique({
        where: { id: authReq.user.id },
        select: { tenantId: true },
      });
      tenantId = user?.tenantId;
    }

    // Last resort: Get first active LinkedIn account's tenant
    if (!tenantId) {
      const linkedInAccount = await prisma.linkedInAccount.findFirst({
        where: { isActive: true },
        select: { tenantId: true },
      });
      tenantId = linkedInAccount?.tenantId;
    }

    if (!tenantId) {
      return res.json({
        success: true,
        data: [],
        accounts: [],
        message: 'No tenant found',
      });
    }

    // Get all LinkedIn accounts for this tenant (for the dropdown filter)
    const linkedInAccounts = await prisma.linkedInAccount.findMany({
      where: { tenantId },
      select: {
        id: true,
        profileName: true,
        profileUrl: true,
        isActive: true,
        status: true,
      },
    });

    // Build where clause
    const whereClause: any = { tenantId };
    
    // Filter by specific account if provided
    if (accountId && typeof accountId === 'string') {
      whereClause.linkedInAccountId = accountId;
    }

    // If activeOnly, filter to prospects with actual activity
    if (activeOnly === 'true') {
      whereClause.OR = [
        { totalMessageCount: { gt: 0 } },
        { hasReplied: true },
        { chatId: { not: null } },
        { status: { in: ['REPLIED', 'MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT', 'HOT_LEAD', 'QUALIFICATION', 'LTFU', 'REVIEW'] } },
      ];
    }

    // Get prospects with Step 1 tracking fields
    const prospects = await prisma.prospect.findMany({
      where: whereClause,
      select: {
        id: true,
        fullName: true,
        company: true,
        position: true,
        linkedInUrl: true,
        avatarUrl: true,
        // Connection & Status
        status: true,
        connectionAcceptedAt: true,
        // Step 1 Tracking Fields
        chatId: true,
        linkedinThread: true,
        lastMessageText: true,
        messagesSentCount: true,
        messagesReceivedCount: true,
        totalMessageCount: true,
        hasReplied: true,
        lastContactedByProspectAt: true,
        nextFollowUpDate: true,
        lastMessageAt: true,
        repliedAt: true,
        // LinkedIn Account info
        linkedInAccountId: true,
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            profileUrl: true,
          },
        },
        // Timestamps
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [
        { hasReplied: 'desc' },
        { totalMessageCount: 'desc' },
        { updatedAt: 'desc' },
      ],
    });

    // Calculate summary stats
    const stats = {
      totalProspects: prospects.length,
      withReplies: prospects.filter(p => p.hasReplied).length,
      withMessages: prospects.filter(p => p.totalMessageCount > 0).length,
      withConversation: prospects.filter(p => p.chatId !== null).length,
      pendingFollowUp: prospects.filter(p => p.nextFollowUpDate && new Date(p.nextFollowUpDate) <= new Date()).length,
      byStatus: prospects.reduce((acc, p) => {
        acc[p.status] = (acc[p.status] || 0) + 1;
        return acc;
      }, {} as Record<string, number>),
      byAccount: prospects.reduce((acc, p) => {
        const accountName = p.linkedInAccount?.profileName || 'Unknown';
        acc[accountName] = (acc[accountName] || 0) + 1;
        return acc;
      }, {} as Record<string, number>),
    };

    return res.json({
      success: true,
      data: prospects,
      accounts: linkedInAccounts,
      stats,
    });
  } catch (error: any) {
    console.error('Error getting prospects with tracking:', error);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * GET /api/v1/prospects/:id/thread
 * Get the full conversation thread for a specific prospect
 */
export async function getProspectThread(req: Request, res: Response) {
  try {
    const { id } = req.params;

    const prospect = await prisma.prospect.findUnique({
      where: { id },
      select: {
        id: true,
        fullName: true,
        chatId: true,
        linkedinThread: true,
        lastMessageText: true,
        messagesSentCount: true,
        messagesReceivedCount: true,
        totalMessageCount: true,
        hasReplied: true,
        lastContactedByProspectAt: true,
        nextFollowUpDate: true,
        status: true,
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found',
      });
    }

    return res.json({
      success: true,
      data: prospect,
    });
  } catch (error: any) {
    console.error('Error getting prospect thread:', error);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

// ============================================
// Add this to your prospects.controller.ts
// ============================================

/**
 * GET /api/v1/prospects/with-messages
 * Get all prospects who have received messages
 */
export async function getProspectsWithMessages(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const { prisma } = await import('../../db/prisma/client.js');

    // Try to get tenantId from multiple sources
    let tenantId = authReq.user?.tenantId;

    // Fallback: Get from user table
    if (!tenantId && authReq.user?.id) {
      const user = await prisma.user.findUnique({
        where: { id: authReq.user.id },
        select: { tenantId: true },
      });
      tenantId = user?.tenantId;
    }

    // Last resort: Get first active LinkedIn account's tenant
    if (!tenantId) {
      // Retry once on transient Prisma P2010 (SocketTimeout) errors
      let linkedInAccount: any = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          linkedInAccount = await prisma.linkedInAccount.findFirst({
            where: { isActive: true },
            select: { tenantId: true },
          });
          break;
        } catch (err: any) {
          console.warn(
            `[prospect.controller] linkedInAccount.findFirst attempt ${attempt} failed:`,
            err?.code || err?.message,
          );
          if (attempt === 2) throw err;
          // small backoff
          await new Promise((r) => setTimeout(r, 400));
        }
      }
      tenantId = linkedInAccount?.tenantId;
    }

    // Return empty array instead of error (graceful handling)
    if (!tenantId) {
      return res.json({
        success: true,
        data: [],
        message: 'No tenant found',
      });
    }

    // Get LinkedIn account
    // Defensive: retry findFirst to handle transient DB timeouts (P2010)
    let linkedInAccount: any = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        linkedInAccount = await prisma.linkedInAccount.findFirst({
          where: { tenantId, isActive: true },
        });
        break;
      } catch (err: any) {
        console.warn(
          `[prospect.controller] linkedInAccount.findFirst attempt ${attempt} failed:`,
          err?.code || err?.message,
        );
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    if (!linkedInAccount) {
      return res.json({
        success: true,
        data: [],
      });
    }

    // Get messages
    const messages = await prisma.message.findMany({
      where: {
        linkedInAccountId: linkedInAccount.id,
        status: 'SENT',
      },
      include: {
        prospect: {
          select: {
            id: true,
            linkedInId: true,
            fullName: true,
          },
        },
      },
      orderBy: { sentAt: 'desc' },
    });

    return res.json({
      success: true,
      data: messages,
    });
  } catch (error: any) {
    console.error('Error:', error);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * PATCH /api/v1/prospects/:id/status
 * Update prospect status (for Kanban board)
 */
export async function updateProspectStatus(req: Request, res: Response) {
  try {
    const tenantId = (req as any).user.tenantId;
    const { id } = req.params;
    const { status } = req.body;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Prospect ID is required',
      });
    }

    if (!status) {
      return res.status(400).json({
        success: false,
        message: 'Status is required',
      });
    }

    // Verify prospect belongs to tenant
    const prospect = await prisma.prospect.findFirst({
      where: { id, tenantId },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found',
      });
    }

    // Update prospect status
    const updated = await prisma.prospect.update({
      where: { id },
      data: { status: status as any },
    });

    res.json({
      success: true,
      data: updated,
    });
  } catch (error: any) {
    console.error('Error updating prospect status:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to update prospect status',
    });
  }
}

/**
 * GET /api/v1/prospects/:id
 * Get single prospect by ID
 */
export async function getProspect(req: Request, res: Response) {
  try {
    const tenantId = (req as any).user.tenantId;
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Prospect ID is required',
      });
    }

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { prospectService } = await import('./prospect.service.js');
    const prospect = await prospectService.getProspect(id, tenantId);

    return res.json({
      success: true,
      data: prospect,
    });
  } catch (error: any) {
    console.error('Error getting prospect:', error);
    return res.status(error.message?.includes('not found') ? 404 : 500).json({
      success: false,
      message: error.message || 'Failed to get prospect',
    });
  }
}

/**
 * PATCH /api/v1/prospects/:id
 * Update prospect fields (e.g., adjustedMessage1 for catchup wishes)
 */
export async function updateProspect(req: Request, res: Response) {
  try {
    const tenantId = (req as any).user.tenantId;
    const { id } = req.params;
    const updateData = req.body;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Prospect ID is required',
      });
    }

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    // Verify prospect belongs to tenant
    const prospect = await prisma.prospect.findFirst({
      where: { id, tenantId },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found',
      });
    }

    // Only allow updating specific fields
    const allowedFields = ['adjustedMessage1'];
    const fieldsToUpdate: any = {};
    
    for (const field of allowedFields) {
      if (field in updateData) {
        fieldsToUpdate[field] = updateData[field];
      }
    }

    if (Object.keys(fieldsToUpdate).length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid fields to update',
      });
    }

    // Update prospect
    const updated = await prisma.prospect.update({
      where: { id },
      data: fieldsToUpdate,
    });

    res.json({
      success: true,
      data: updated,
    });
  } catch (error: any) {
    console.error('Error updating prospect:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to update prospect',
    });
  }
}

/**
 * GET /api/v1/prospects/catchup
 * Get catchup prospects (prospects with pending catchup anniversaries)
 * These are prospects that have a related CatchupAnniversary with wishStatus='PENDING' and isConnected=true
 */
export async function getCatchupProspects(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    // Get today's date for filtering anniversaries (today and future)
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Get catchup anniversaries that are pending and connected, for today and future dates
    const catchupAnniversaries = await prisma.catchupAnniversary.findMany({
      where: {
        tenantId,
        wishStatus: 'PENDING',
        isConnected: true,
        anniversaryDate: {
          gte: today, // Today and future anniversaries
        },
      },
      select: {
        linkedInId: true,
        linkedInUrl: true,
        fullName: true,
        anniversaryDate: true,
        anniversaryType: true,
        years: true,
      },
    });

    // Get unique LinkedIn IDs/URLs from anniversaries
    const linkedInIds = catchupAnniversaries
      .map((a) => a.linkedInId)
      .filter(Boolean) as string[];
    const linkedInUrls = catchupAnniversaries
      .map((a) => a.linkedInUrl)
      .filter(Boolean) as string[];

    if (linkedInIds.length === 0 && linkedInUrls.length === 0) {
      return res.json({
        success: true,
        data: [],
      });
    }

    // Find prospects that match these anniversaries
    const prospects = await prisma.prospect.findMany({
      where: {
        tenantId,
        AND: [
          {
            OR: [
              ...(linkedInIds.length > 0 ? [{ linkedInId: { in: linkedInIds } }] : []),
              ...(linkedInUrls.length > 0 ? [{ linkedInUrl: { in: linkedInUrls } }] : []),
            ],
          },
          {
            // Only get connected prospects
            OR: [
              { status: 'CONNECTED' },
              { status: 'ACCEPTED_REQUEST' },
              { connectionAcceptedAt: { not: null } },
            ],
          },
        ],
      },
      select: {
        id: true,
        fullName: true,
        headline: true,
        company: true,
        position: true,
        location: true,
        avatarUrl: true,
        linkedInUrl: true,
        status: true,
        connectionAcceptedAt: true,
        sentFirstMessage: true,
        createdAt: true,
        connectionAutomationId: true,
        linkedInId: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // Map prospects with their anniversary data
    const prospectsWithAnniversary = prospects.map((prospect) => {
      const anniversary = catchupAnniversaries.find(
        (a) =>
          (a.linkedInId && a.linkedInId === prospect.linkedInId) ||
          (a.linkedInUrl && a.linkedInUrl === prospect.linkedInUrl)
      );
      return {
        ...prospect,
        anniversaryDate: anniversary?.anniversaryDate,
        anniversaryType: anniversary?.anniversaryType,
        years: anniversary?.years,
      };
    });

    return res.json({
      success: true,
      data: prospectsWithAnniversary,
    });
  } catch (error: any) {
    console.error('Error getting catchup prospects:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to get catchup prospects',
    });
  }
}

// import { Request, Response } from 'express';
// import { prospectService } from './prospect.service.js';
// import { AuthRequest } from '../../middlewares/auth.middleware.js';

// /**
//  * Prospect Controller
//  * Handles prospect management requests
//  */

// /**
//  * GET /api/v1/prospects
//  * List prospects with filters and pagination
//  * Query params: ?accountId=xxx&status=xxx&limit=50&page=1
//  */
// export async function listProspects(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { accountId, status, campaignId, search, page, limit } = req.query;

//     // If accountId is provided, filter by linkedInAccountId
//     const filters: any = {};
//     if (status) filters.status = status;
//     if (campaignId) filters.campaignId = campaignId as string;
//     if (search) filters.search = search as string;
//     if (page) filters.page = parseInt(page as string) || 1;
//     if (limit) filters.limit = parseInt(limit as string) || 20;

//     // Get prospects for the tenant
//     const result = await prospectService.listProspects(user.tenantId, filters);

//     // If accountId filter is provided, filter results
//     let prospects = result.prospects;
//     if (accountId) {
//       prospects = prospects.filter((p: any) => p.linkedInAccountId === accountId);
//     }

//     res.json({
//       success: true,
//       data: prospects,
//       pagination: result.pagination,
//     });
//   } catch (error: any) {
//     console.error('List prospects error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to list prospects',
//     });
//   }
// }

// /**
//  * GET /api/v1/prospects/:id
//  * Get single prospect
//  */
// export async function getProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { id } = req.params;

//     if (!id) {
//       return res.status(400).json({
//         success: false,
//         message: 'Prospect ID is required'
//       });
//     }

//     const prospect = await prospectService.getProspect(id, user.tenantId);

//     res.json({
//       success: true,
//       data: prospect,
//     });
//   } catch (error: any) {
//     console.error('Get prospect error:', error);
//     res.status(404).json({
//       success: false,
//       message: error.message || 'Prospect not found',
//     });
//   }
// }

// /**
//  * POST /api/v1/prospects
//  * Create prospect manually
//  */
// export async function createProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { linkedInAccountId, ...prospectData } = req.body;

//     if (!linkedInAccountId) {
//       return res.status(400).json({
//         success: false,
//         message: 'linkedInAccountId is required',
//       });
//     }

//     const prospect = await prospectService.createProspect(user.tenantId, linkedInAccountId, prospectData);

//     res.status(201).json({
//       success: true,
//       data: prospect,
//     });
//   } catch (error: any) {
//     console.error('Create prospect error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to create prospect',
//     });
//   }
// }

// /**
//  * PATCH /api/v1/prospects/:id
//  * Update prospect
//  */
// export async function updateProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { id } = req.params;

//     if (!id) {
//       return res.status(400).json({
//         success: false,
//         message: 'Prospect ID is required'
//       });
//     }

//     const prospect = await prospectService.updateProspect(id, user.tenantId, req.body);

//     res.json({
//       success: true,
//       data: prospect,
//     });
//   } catch (error: any) {
//     console.error('Update prospect error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to update prospect',
//     });
//   }
// }

// /**
//  * DELETE /api/v1/prospects/:id
//  * Delete prospect
//  */
// export async function deleteProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { id } = req.params;

//     if (!id) {
//       return res.status(400).json({
//         success: false,
//         message: 'Prospect ID is required'
//       });
//     }

//     const result = await prospectService.deleteProspect(id, user.tenantId);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Delete prospect error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to delete prospect',
//     });
//   }
// }

// /**
//  * POST /api/v1/prospects/:id/enrich
//  * Trigger AI enrichment
//  */
// export async function enrichProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { id } = req.params;

//     if (!id) {
//       return res.status(400).json({
//         success: false,
//         message: 'Prospect ID is required'
//       });
//     }

//     const result = await prospectService.enrichProspect(id, user.tenantId);

//     res.status(202).json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Enrich prospect error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to enrich prospect',
//     });
//   }
// }

// /**
//  * POST /api/v1/prospects/bulk-import
//  * Bulk import prospects
//  */
// export async function bulkImport(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { linkedInAccountId, prospects } = req.body;

//     if (!linkedInAccountId || !prospects || !Array.isArray(prospects)) {
//       return res.status(400).json({
//         success: false,
//         message: 'linkedInAccountId and prospects (array) are required',
//       });
//     }

//     const result = await prospectService.bulkImport(user.tenantId, linkedInAccountId, prospects);

//     res.status(201).json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Bulk import error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to bulk import prospects',
//     });
//   }
// }

/**
 * POST /api/v1/prospects/fix-inmail-replies
 * Fix prospects that have InMail replies but don't have inmailReplied flag set
 * This is a one-time fix for existing data
 */
export async function fixInmailReplies(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    // Find all InMailMessage records with status REPLIED
    const repliedInMails = await prisma.inMailMessage.findMany({
      where: {
        status: 'REPLIED',
        prospect: {
          tenantId,
        },
      },
      include: {
        prospect: true,
      },
    });

    console.log(`[Fix InMail Replies] Found ${repliedInMails.length} InMail replies to fix`);

    let fixed = 0;
    let alreadyFixed = 0;
    const errors: string[] = [];

    for (const inmail of repliedInMails) {
      try {
        // Check if prospect already has flags set
        if (inmail.prospect.inmailReplied === true && inmail.prospect.inmailSent === true) {
          alreadyFixed++;
          continue;
        }

        // Update prospect with correct flags
        await prisma.prospect.update({
          where: { id: inmail.prospectId },
          data: {
            inmailReplied: true,
            inmailSent: true,
            // Also set inmailSentAt if not set
            inmailSentAt: inmail.prospect.inmailSentAt || inmail.sentAt || new Date(),
          },
        });

        fixed++;
        console.log(`[Fix InMail Replies] ✅ Fixed prospect: ${inmail.prospect.fullName}`);
      } catch (error: any) {
        errors.push(`${inmail.prospect.fullName}: ${error.message}`);
        console.error(`[Fix InMail Replies] ❌ Error fixing ${inmail.prospect.fullName}:`, error);
      }
    }

    // Also check prospects that have inmailSent=true and hasReplied=true but inmailReplied=false
    const prospectsWithReplies = await prisma.prospect.findMany({
      where: {
        tenantId,
        inmailSent: true,
        hasReplied: true,
        inmailReplied: false,
      },
    });

    console.log(`[Fix InMail Replies] Found ${prospectsWithReplies.length} additional prospects to fix`);

    for (const prospect of prospectsWithReplies) {
      try {
        // Check if there's an InMailMessage record
        const inmail = await prisma.inMailMessage.findFirst({
          where: {
            prospectId: prospect.id,
            status: { in: ['SENT', 'FOLLOW_UP', 'REPLIED'] },
          },
        });

        if (inmail) {
          await prisma.prospect.update({
            where: { id: prospect.id },
            data: {
              inmailReplied: true,
            },
          });

          fixed++;
          console.log(`[Fix InMail Replies] ✅ Fixed prospect: ${prospect.fullName}`);
        }
      } catch (error: any) {
        errors.push(`${prospect.fullName}: ${error.message}`);
        console.error(`[Fix InMail Replies] ❌ Error fixing ${prospect.fullName}:`, error);
      }
    }

    return res.json({
      success: true,
      data: {
        fixed,
        alreadyFixed,
        errors: errors.length > 0 ? errors : undefined,
      },
      message: `Fixed ${fixed} prospects, ${alreadyFixed} were already correct`,
    });
  } catch (error: any) {
    console.error('Error fixing InMail replies:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to fix InMail replies',
    });
  }
}

// /**
//  * GET /api/v1/prospects/stats
//  * Get prospect statistics
//  */
// export async function getProspectStats(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { campaignId } = req.query;

//     const stats = await prospectService.getProspectStats(user.tenantId, campaignId as string);

//     res.json({
//       success: true,
//       data: stats,
//     });
//   } catch (error: any) {
//     console.error('Get prospect stats error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to get prospect stats',
//     });
//   }
// }
