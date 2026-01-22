import { Response } from "express";
import { AuthRequest } from "../../middlewares/auth.middleware.js";
import { adminPanelService } from "./admin-panel.service.js";
import { createUserSchema } from "./admin-panel.validation.js";

export class AdminPanelController {
  /**
   * GET /api/v1/admin/linkedin/accounts
   * Get all LinkedIn accounts with user email information
   */
  async getAllLinkedInAccounts(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const accounts = await adminPanelService.getAllLinkedInAccountsWithUsers();

      return res.status(200).json({
        success: true,
        data: accounts,
        count: accounts.length,
      });
    } catch (error: any) {
      console.error("[getAllLinkedInAccounts] Error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to fetch LinkedIn accounts",
      });
    }
  }

  /**
   * POST /api/v1/admin/linkedin/accounts/:accountId/disconnect
   * Disconnect/Disable a LinkedIn account
   */
  async disconnectLinkedInAccount(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const { accountId } = req.params;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: "Account ID is required",
        });
      }

      const account = await adminPanelService.disconnectLinkedInAccount(accountId);

      return res.status(200).json({
        success: true,
        message: "LinkedIn account disconnected successfully",
        data: account,
      });
    } catch (error: any) {
      console.error("[disconnectLinkedInAccount] Error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to disconnect LinkedIn account",
      });
    }
  }

  /**
   * DELETE /api/v1/admin/linkedin/accounts/:accountId
   * Remove/Delete a LinkedIn account completely
   */
  async removeLinkedInAccount(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const { accountId } = req.params;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: "Account ID is required",
        });
      }

      const result = await adminPanelService.removeLinkedInAccount(accountId);

      return res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error: any) {
      console.error("[removeLinkedInAccount] Error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to remove LinkedIn account",
      });
    }
  }

  /**
   * POST /api/v1/admin/linkedin/accounts/:accountId/enable
   * Re-enable a LinkedIn account
   */
  async enableLinkedInAccount(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const { accountId } = req.params;

      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: "Account ID is required",
        });
      }

      const account = await adminPanelService.enableLinkedInAccount(accountId);

      return res.status(200).json({
        success: true,
        message: "LinkedIn account enabled successfully",
        data: account,
      });
    } catch (error: any) {
      console.error("[enableLinkedInAccount] Error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to enable LinkedIn account",
      });
    }
  }

  /**
   * GET /api/v1/admin/users
   * Get all users with subscription/plan information
   */
  async getAllUsers(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const users = await adminPanelService.getAllUsersWithSubscriptionInfo();

      return res.status(200).json({
        success: true,
        data: users,
        count: users.length,
      });
    } catch (error: any) {
      console.error("[getAllUsers] Error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to fetch users",
      });
    }
  }

  /**
   * POST /api/v1/admin/users/:userId/disconnect
   * Disconnect/Remove a user
   */
  async disconnectUser(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const { userId } = req.params;

      if (!userId) {
        return res.status(400).json({
          success: false,
          message: "User ID is required",
        });
      }

      const result = await adminPanelService.disconnectUser(userId);

      return res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error: any) {
      console.error("[disconnectUser] Error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to disconnect user",
      });
    }
  }

  /**
   * DELETE /api/v1/admin/users/:userId
   * Remove/Delete a user completely
   */
  async removeUser(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const { userId } = req.params;

      if (!userId) {
        return res.status(400).json({
          success: false,
          message: "User ID is required",
        });
      }

      const result = await adminPanelService.removeUser(userId);

      return res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error: any) {
      console.error("[removeUser] Error:", error);
      
      // Handle specific error types with appropriate status codes
      if (error.message?.includes("User not found")) {
        return res.status(404).json({
          success: false,
          message: error.message,
        });
      }
      
      // Note: We now handle deletion of tenant owners automatically,
      // including cases where they're the only user (tenant is deleted too)
      // So this error should rarely occur, but we keep it for edge cases
      if (error.message?.includes("Cannot remove user") && error.message?.includes("owner")) {
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }

      // Handle Prisma foreign key constraint errors
      if (error.code === 'P2003' || error.message?.includes('Foreign key constraint')) {
        return res.status(400).json({
          success: false,
          message: "Cannot delete user due to database constraints. User may be referenced by other records.",
        });
      }

      return res.status(500).json({
        success: false,
        message: error.message || "Failed to remove user",
      });
    }
  }

  /**
   * POST /api/v1/admin/tenants/:tenantId/transfer-ownership
   * Transfer ownership of a tenant to another user (Admin only)
   */
  async transferOwnership(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const { tenantId } = req.params;
      const { newOwnerId } = req.body;

      if (!tenantId) {
        return res.status(400).json({
          success: false,
          message: "Tenant ID is required",
        });
      }

      if (!newOwnerId) {
        return res.status(400).json({
          success: false,
          message: "New owner ID is required",
        });
      }

      const result = await adminPanelService.transferOwnership(tenantId, newOwnerId);

      return res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error: any) {
      console.error("[transferOwnership] Error:", error);
      
      if (error.message?.includes("not found")) {
        return res.status(404).json({
          success: false,
          message: error.message,
        });
      }

      if (error.message?.includes("must belong") || 
          error.message?.includes("already the owner")) {
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }

      return res.status(500).json({
        success: false,
        message: error.message || "Failed to transfer ownership",
      });
    }
  }

  /**
   * GET /api/v1/admin/billing/invoices
   * Get all invoices with user and plan information
   */
  async getAllInvoices(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const invoices = await adminPanelService.getAllInvoicesWithUserInfo();

      return res.status(200).json({
        success: true,
        data: invoices,
        count: invoices.length,
      });
    } catch (error: any) {
      console.error("[getAllInvoices] Error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to fetch invoices",
      });
    }
  }

  /**
   * POST /api/v1/admin/users/:userId/signup-link
   * Resend signup link for a paid user
   * - Checks payment (invoice) exists for the email
   * - If user already completed signup, returns a clear message
   */
  async resendSignupLinkForUser(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const { userId } = req.params;

      if (!userId) {
        return res.status(400).json({
          success: false,
          message: "User ID is required",
        });
      }

      try {
        const result = await adminPanelService.resendSignupLinkForUser(userId);

        return res.status(200).json({
          success: true,
          message: "Signup link sent successfully (valid for 24 hours, one-time use)",
          data: result,
        });
      } catch (err: any) {
        // Business logic errors (user exists, no payment, etc.)
        return res.status(400).json({
          success: false,
          message: err.message || "Failed to send signup link",
        });
      }
    } catch (error: any) {
      console.error("[resendSignupLinkForUser] Error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to send signup link",
      });
    }
  }

  /**
   * POST /api/v1/admin/users
   * Create a new user (Admin only)
   */
  async createUser(req: AuthRequest, res: Response) {
    try {
      if (!req.user?.isAdmin) {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }

      const data = createUserSchema.parse(req.body);

      const result = await adminPanelService.createUser(data);

      return res.status(201).json({
        success: true,
        message: "User created successfully",
        data: result,
      });
    } catch (error: any) {
      console.error("[createUser] Error:", error);
      
      // Handle validation errors
      if (error.name === 'ZodError') {
        return res.status(400).json({
          success: false,
          message: "Validation error",
          errors: error.errors,
        });
      }

      // Handle business logic errors
      if (error.message.includes('already exists') || error.message.includes('not found')) {
        return res.status(400).json({
          success: false,
          message: error.message,
        });
      }

      return res.status(500).json({
        success: false,
        message: error.message || "Failed to create user",
      });
    }
  }
}

export const adminPanelController = new AdminPanelController();
