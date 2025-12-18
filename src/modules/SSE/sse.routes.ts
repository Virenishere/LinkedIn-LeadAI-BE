import { Router, Request, Response } from 'express';
import { addClient, removeClient, getConnectedClients } from './sse.manager.js';
import { verifyAccessToken } from '../../utils/auth.js';
import { authenticateToken, AuthRequest } from '../../middlewares/auth.middleware.js';

const router = Router();

/**
 * GET /api/v1/sse/messages
 * Server-Sent Events endpoint for real-time messages
 * No bearer token in headers - token passed as query parameter
 */
router.get('/messages', (req: Request, res: Response) => {
  const token = req.query.token as string;

  if (!token) {
    console.error('❌ SSE: No token provided');
    return res.status(401).json({ message: 'Token missing' });
  }

  try {
    // Verify token using your existing auth utility
    const payload: any = verifyAccessToken(token);
    const userId = payload.sub;

    if (!userId) {
      console.error('❌ SSE: Invalid token payload - no sub');
      return res.status(401).json({ message: 'Invalid token payload' });
    }

    console.log('🔌 SSE connection request from user:', userId);

    // Set SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering

    // CORS headers for SSE
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Credentials', 'true');

    // Flush headers immediately
    res.flushHeaders();

    // Send initial connection message
    res.write(
      `data: ${JSON.stringify({
        type: 'connected',
        userId,
        timestamp: new Date().toISOString(),
        message: 'SSE connection established',
      })}\n\n`,
    );

    // Add client to SSE manager
    addClient(userId, res);

    // Keep-alive heartbeat (every 30 seconds)
    const heartbeat = setInterval(() => {
      try {
        // Send a comment (ignored by EventSource but keeps connection alive)
        res.write(`:heartbeat ${Date.now()}\n\n`);
      } catch (err) {
        console.error('❌ SSE: Heartbeat failed for user:', userId);
        clearInterval(heartbeat);
        removeClient(userId);
      }
    }, 30000);

    // Handle client disconnect
    req.on('close', () => {
      console.log('🔌 SSE connection closed for user:', userId);
      clearInterval(heartbeat);
      removeClient(userId);
    });

    req.on('error', (err) => {
      console.error('❌ SSE connection error for user:', userId, err.message);
      clearInterval(heartbeat);
      removeClient(userId);
    });
  } catch (err: any) {
    console.error('❌ SSE authentication error:', err.message);
    return res.status(401).json({
      message: err.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token',
    });
  }
});

/**
 * GET /api/v1/sse/status
 * Check SSE server status and connected clients count
 * Requires authentication
 */
router.get('/status', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const connectedClients = getConnectedClients();
    const isUserConnected = req.user?.id ? connectedClients.includes(req.user.id) : false;

    res.json({
      success: true,
      data: {
        totalConnections: connectedClients.length,
        userConnected: isUserConnected,
        userId: req.user?.id,
        serverTime: new Date().toISOString(),
      },
    });
  } catch (error: any) {
    console.error('❌ [SSE Status] Error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/v1/sse/clients
 * Get list of connected clients (admin only)
 * Requires authentication and admin role
 */
router.get('/clients', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Admin access required',
      });
    }

    const connectedClients = getConnectedClients();

    res.json({
      success: true,
      data: {
        count: connectedClients.length,
        clients: connectedClients,
      },
    });
  } catch (error: any) {
    console.error('❌ [SSE Clients] Error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * POST /api/v1/sse/test
 * Test SSE by sending a test message to yourself
 * Requires authentication
 */
router.post('/test', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'User ID not found',
      });
    }

    const { pushToClient } = await import('./sse.manager.js');

    const testMessage = {
      type: 'test_message',
      message: 'This is a test SSE message',
      timestamp: new Date().toISOString(),
      from: 'SSE Test Endpoint',
    };

    const pushed = pushToClient(userId, testMessage);

    res.json({
      success: true,
      pushed,
      message: pushed ? 'Test message sent successfully' : 'User not connected to SSE',
    });
  } catch (error: any) {
    console.error('❌ [SSE Test] Error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

export default router;
