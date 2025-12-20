import { Request, Response } from 'express';
import { messagesService } from './message.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
/**
 * POST /api/v1/messages/send
 * Send a message to a LinkedIn conversation
 */
export async function sendMessage(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { chatId, message } = req.body;

    // Validation
    if (!chatId) {
      return res.status(400).json({
        success: false,
        error: 'chatId is required',
      });
    }

    if (!message || typeof message !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'message (string) is required',
      });
    }

    if (message.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'message cannot be empty',
      });
    }

    if (message.length > 8000) {
      return res.status(400).json({
        success: false,
        error: 'message is too long (max 8000 characters)',
      });
    }

    // Send message
    const result = await messagesService.sendMessage({
      chatId,
      message: message.trim(),
      tenantId,
    });

    res.json({
      success: true,
      data: result,
      message: 'Message sent successfully',
    });
  } catch (error: any) {
    console.error('❌ Send message error:', error);

    // Handle specific error cases
    if (error.message.includes('No active LinkedIn account')) {
      return res.status(404).json({
        success: false,
        error: error.message,
      });
    }

    if (error.message.includes('UNIPILE_API_KEY not configured')) {
      return res.status(500).json({
        success: false,
        error: 'Server configuration error',
      });
    }

    res.status(500).json({
      success: false,
      error: error.message || 'Failed to send message',
    });
  }
}

/**
 * GET /api/v1/messages/test-unipile
 * Test Unipile API connectivity and discover correct endpoints
 */
export async function testUnipileConnection(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { chatId } = req.query;

    console.log('🧪 Testing Unipile connection for tenant:', tenantId);

    // Get LinkedIn account
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: {
        tenantId,
        isActive: true,
        status: 'OK',
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!linkedInAccount) {
      return res.status(404).json({
        success: false,
        error: 'No active LinkedIn account found',
        hint: 'Please connect a LinkedIn account first',
      });
    }

    const unipileAccessToken = process.env.UNIPILE_ACCESS_TOKEN;
    const unipileDsn = process.env.UNIPILE_DSN;

    if (!unipileAccessToken || !unipileDsn) {
      return res.status(500).json({
        success: false,
        error: 'Unipile configuration missing',
        missing: {
          accessToken: !unipileAccessToken,
          dsn: !unipileDsn,
        },
      });
    }

    const baseUrl = `https://${unipileDsn}`;

    console.log('🔍 Testing with:', {
      accountId: linkedInAccount.unipileId,
      baseUrl,
      chatId: chatId || 'not provided',
    });

    // Test various endpoints
    const tests = [
      {
        name: 'Get Account Info',
        method: 'GET',
        url: `${baseUrl}/api/v1/accounts/${linkedInAccount.unipileId}`,
        description: 'Check if account exists and is valid',
      },
      {
        name: 'List All Chats',
        method: 'GET',
        url: `${baseUrl}/api/v1/chats?account_id=${linkedInAccount.unipileId}&limit=10`,
        description: 'Get list of conversations',
      },
      {
        name: 'Get All Accounts',
        method: 'GET',
        url: `${baseUrl}/api/v1/accounts`,
        description: 'List all connected accounts',
      },
    ];

    // Add chat-specific tests if chatId provided
    if (chatId) {
      tests.push(
        {
          name: 'Get Chat Details',
          method: 'GET',
          url: `${baseUrl}/api/v1/chats/${chatId}?account_id=${linkedInAccount.unipileId}`,
          description: 'Get specific chat information',
        },
        {
          name: 'Get Chat Messages',
          method: 'GET',
          url: `${baseUrl}/api/v1/chats/${chatId}/messages?account_id=${linkedInAccount.unipileId}`,
          description: 'Get messages in this chat',
        },
        {
          name: 'Send Message - Endpoint 1',
          method: 'POST',
          url: `${baseUrl}/api/v1/chats/${chatId}/messages`,
          description: 'Try sending to /chats/{chatId}/messages',
          body: {
            account_id: linkedInAccount.unipileId,
            text: '[TEST] This is a test message',
          },
        },
        {
          name: 'Send Message - Endpoint 2',
          method: 'POST',
          url: `${baseUrl}/api/v1/messages`,
          description: 'Try sending to /messages',
          body: {
            account_id: linkedInAccount.unipileId,
            chat_id: chatId,
            text: '[TEST] This is a test message',
          },
        },
        {
          name: 'Send Message - Endpoint 3',
          method: 'POST',
          url: `${baseUrl}/api/v1/messaging/messages`,
          description: 'Try sending to /messaging/messages',
          body: {
            account_id: linkedInAccount.unipileId,
            chat_id: chatId,
            text: '[TEST] This is a test message',
          },
        },
      );
    }

    const results = [];

    for (const test of tests) {
      try {
        console.log(`🔄 Testing: ${test.name} - ${test.method} ${test.url}`);

        const fetchOptions: any = {
          method: test.method,
          headers: {
            Authorization: `Bearer ${unipileAccessToken}`,
            'Content-Type': 'application/json',
          },
        };

        if (test.body) {
          fetchOptions.body = JSON.stringify(test.body);
        }

        const response = await fetch(test.url, fetchOptions);
        const responseText = await response.text();

        let parsedResponse;
        try {
          parsedResponse = JSON.parse(responseText);
        } catch {
          parsedResponse = responseText;
        }

        const result = {
          test: test.name,
          method: test.method,
          url: test.url,
          description: test.description,
          status: response.status,
          statusText: response.statusText,
          success: response.ok,
          response: parsedResponse,
          headers: Object.fromEntries(response.headers.entries()),
        };

        if (test.body) {
          result['requestBody'] = test.body;
        }

        results.push(result);

        if (response.ok) {
          console.log(`✅ ${test.name}: SUCCESS`);
        } else {
          console.log(`❌ ${test.name}: ${response.status} ${response.statusText}`);
        }
      } catch (error: any) {
        console.error(`❌ ${test.name}: ${error.message}`);
        results.push({
          test: test.name,
          method: test.method,
          url: test.url,
          description: test.description,
          error: error.message,
          success: false,
        });
      }
    }

    // Summary
    const successful = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;

    res.json({
      success: true,
      summary: {
        total: results.length,
        successful,
        failed,
        accountId: linkedInAccount.unipileId,
        baseUrl,
        chatId: chatId || 'not provided',
      },
      recommendation: chatId
        ? 'Check which "Send Message" endpoint returned 200/201 status'
        : 'Provide a chatId query parameter to test message sending endpoints',
      tests: results,
    });
  } catch (error: any) {
    console.error('❌ Test error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined,
    });
  }
}
/**
 * GET /api/v1/messages/history/:chatId
 * Get message history for a conversation
 */
export async function getMessageHistory(req: Request, res: Response) {
  try {
    const { chatId } = req.params;
    const limit = parseInt(req.query.limit as string) || 50;

    if (!chatId) {
      return res.status(400).json({
        success: false,
        error: 'chatId is required',
      });
    }

    if (limit < 1 || limit > 200) {
      return res.status(400).json({
        success: false,
        error: 'limit must be between 1 and 200',
      });
    }

    const messages = await messagesService.getMessageHistory(chatId, limit);

    res.json({
      success: true,
      data: {
        chatId,
        count: messages.length,
        messages,
      },
    });
  } catch (error: any) {
    console.error('❌ Get message history error:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to fetch message history',
    });
  }
}

/**
 * GET /api/v1/messages/chats
 * Get all active chats for the tenant
 */
export async function getActiveChats(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;

    const chats = await messagesService.getActiveChats(tenantId);

    res.json({
      success: true,
      data: {
        count: chats.length,
        chats,
      },
    });
  } catch (error: any) {
    console.error('❌ Get active chats error:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to fetch active chats',
    });
  }
}
