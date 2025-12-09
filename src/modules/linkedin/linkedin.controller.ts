import { Request, Response } from "express";
import { linkedinService } from "./linkedin.service.js";
import { connectLinkedInSchema } from "./linkedin.validation.js";

class LinkedInController {
  async connect(req: Request, res: Response) {
    try {
      // Validate request body
      const parsed = connectLinkedInSchema.safeParse(req.body);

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
      const userId = (req as any).user?.id;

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
}

export const linkedinController = new LinkedInController();