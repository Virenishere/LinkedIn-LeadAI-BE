import { Router, Request, Response } from 'express';
import { addClient, removeClient, getConnectedClients } from './sse.manager.js';
import { verifyAccessToken } from '../../utils/auth.js';
import { authenticateToken, AuthRequest } from '../../middlewares/auth.middleware.js';

const router = Router();

/**
 * GET /api/v1/sse/messages
 * Server-Sent Events endpoint for real-time messages
 * ✅ IMPROVED: Better error handling and connection management
 */
router.get('/messages', (req: Request, res: Response) => {
  const token = req.query.token as string;

  if (!token) {
    console.error('❌ SSE: No token provided');
    return res.status(401).json({ message: 'Token missing' });
  }

  try {
    // Verify token
    const payload: any = verifyAccessToken(token);
    const userId = payload.sub;

    if (!userId) {
      console.error('❌ SSE: Invalid token payload - no sub');
      return res.status(401).json({ message: 'Invalid token payload' });
    }

    console.log('🔌 SSE connection request from user:', userId);

    // ✅ Set SSE headers BEFORE any writes
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    // CORS headers
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Credentials', 'true');

    // ✅ Set timeout to prevent premature closure
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
    req.socket.setKeepAlive(true);

    // Flush headers
    res.flushHeaders();

    // Send initial connection message
    const initialMessage = JSON.stringify({
      type: 'connected',
      userId,
      timestamp: new Date().toISOString(),
      message: 'SSE connection established',
    });

    res.write(`data: ${initialMessage}\n\n`);

    // Add client to manager
    addClient(userId, res);

    // ✅ Improved heartbeat with error handling
    const heartbeatInterval = setInterval(() => {
      try {
        if (res.writableEnded || res.socket?.destroyed) {
          console.log('⚠️ SSE: Socket already closed for user:', userId);
          clearInterval(heartbeatInterval);
          removeClient(userId);
          return;
        }

        // Send heartbeat comment
        res.write(`:heartbeat ${Date.now()}\n\n`);
      } catch (err: any) {
        console.error('❌ SSE: Heartbeat failed for user:', userId, err.message);
        clearInterval(heartbeatInterval);
        removeClient(userId);
      }
    }, 30000);

    // ✅ Handle client disconnect
    const cleanup = () => {
      console.log('🔌 SSE connection closed for user:', userId);
      clearInterval(heartbeatInterval);
      removeClient(userId);

      // Ensure response is ended
      if (!res.writableEnded) {
        try {
          res.end();
        } catch (err) {
          console.error('❌ Error ending response:', err);
        }
      }
    };

    req.on('close', cleanup);
    req.on('error', (err) => {
      console.error('❌ SSE connection error for user:', userId, err.message);
      cleanup();
    });

    // ✅ Handle socket errors
    req.socket?.on('error', (err) => {
      console.error('❌ SSE socket error for user:', userId, err.message);
      cleanup();
    });
  } catch (err: any) {
    console.error('❌ SSE authentication error:', err.message);

    // Only send response if headers haven't been sent
    if (!res.headersSent) {
      return res.status(401).json({
        message: err.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token',
      });
    }
  }
});

/**
 * GET /api/v1/sse/status
 * Check SSE server status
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
 * Test SSE by sending a test message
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
