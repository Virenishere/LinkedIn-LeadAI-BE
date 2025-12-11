import { Request, Response } from "express";
import { linkedinService } from "./linkedin.service.js";
import { connectLinkedInSchema, generateAuthLinkSchema, reconnectAccountSchema } from "./linkedin.validation.js";
import { AuthRequest } from "../../middlewares/auth.middleware.js";

class LinkedInController {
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
      console.error("LinkedIn connect error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to connect LinkedIn account",
      });
    }
  }

  async webhook(req: Request, res: Response) {
    try {
      // Get signature from headers (Unipile may send this for verification)
      const signature = req.headers["x-unipile-signature"] as string;

      // For now, we'll accept the webhook and store it
      // TODO: Implement proper signature verification if Unipile provides it
      // If Unipile SDK has webhook.verify, use it:
      // const event = await unipile.webhook.verify(signature, req.body);
      
      // Otherwise, use the raw body
      const event = req.body;

      if (!event) {
        return res.status(400).json({
          success: false,
          message: "Invalid webhook payload",
        });
      }

      // Handle the webhook event
      await linkedinService.handleWebhook(event);

      return res.status(200).json({
        success: true,
        message: "Webhook processed",
      });
    } catch (error: any) {
      console.error("Webhook error:", error);
      return res.status(400).json({
        success: false,
        message: error.message || "Invalid webhook",
      });
    }
  }

  async getAccounts(req: Request, res: Response) {
    try {
      const userId = (req as AuthRequest).user?.id;

      if (!userId) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized",
        });
      }

      const accounts = await linkedinService.getUserLinkedInAccounts(userId);

      return res.status(200).json({
        success: true,
        data: accounts,
      });
    } catch (error: any) {
      console.error("Get accounts error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to fetch LinkedIn accounts",
      });
    }
  }

  /**
   * Generate Hosted Auth Wizard link for LinkedIn connection
   * POST /api/v1/unipile/auth/linkedin
   */
  async generateAuthLink(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;
      if (!user) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized",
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

      const result = await linkedinService.generateHostedAuthLink(
        user.id,
        user.tenantId,
        type || "create",
        accountId
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error("Generate auth link error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to generate auth link",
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
          message: "Unauthorized",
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
          message: "Account not found",
        });
      }

      const result = await linkedinService.generateHostedAuthLink(
        user.id,
        user.tenantId,
        "reconnect",
        account.unipileId
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error("Reconnect account error:", error);
      return res.status(500).json({
        success: false,
        message: error.message || "Failed to generate reconnect link",
      });
    }
  }

  /**
   * Webhook callback from Unipile after account connection
   * POST /api/v1/unipile/auth/callback
   * This endpoint is called by Unipile, not by your frontend
   */
  async authCallback(req: Request, res: Response) {
    try {
      const { status, account_id, name } = req.body;

      if (!status || !account_id || !name) {
        return res.status(400).json({
          success: false,
          message: "Missing required fields",
        });
      }

      console.log("[LinkedIn Auth Callback] Received:", {
        status,
        account_id,
        userId: name,
        timestamp: new Date().toISOString(),
      });

      const result = await linkedinService.handleAuthCallback({
        status,
        account_id,
        name,
      });

      // Always return 200 to Unipile to acknowledge receipt
      return res.status(200).json({
        success: true,
        message: "Callback received",
        data: result,
      });
    } catch (error: any) {
      console.error("Auth callback error:", error);
      // Still return 200 to prevent Unipile from retrying
      return res.status(200).json({
        success: false,
        message: error.message || "Failed to process callback",
      });
    }
  }
}

export const linkedinController = new LinkedInController();