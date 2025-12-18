import { Router } from 'express';
import { addClient, removeClient } from './sse.manager.js';
import { verifyAccessToken } from '../../utils/auth.js';

const router = Router();

router.get('/messages', (req, res) => {
  const token = req.query.token as string;

  if (!token) {
    return res.status(401).json({ message: 'Token missing' });
  }

  try {
    // 🔥 IMPORTANT: use SAME verifier as login
    const payload: any = verifyAccessToken(token);

    // Your access token payload uses `sub`
    const accountId = payload.sub;

    if (!accountId) {
      return res.status(401).json({ message: 'Invalid token payload' });
    }

    /* ===== SSE HEADERS ===== */
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.write('retry: 3000\n\n');

    addClient(accountId, res);

    req.on('close', () => {
      removeClient(accountId);
    });
  } catch (err) {
    console.error('SSE AUTH ERROR:', err);
    return res.status(401).json({ message: 'Invalid token' });
  }
});

export default router;
