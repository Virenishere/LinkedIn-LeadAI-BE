/**
 * Configuration Index
 * Centralized export for all configuration modules
 */

// App config (must be first for dotenv)
export { appConfig, validateConfig } from './app.js';

// Third-party integrations
export { unipile, unipileConfig } from './unipile.js';
export { openai, aiConfig } from './openai.js';
export { redisConnection, redisConfigValues, getRedis } from './redis.js';
export { stripeConfig, getStripe } from './stripe.js';
export { sesClient, emailConfigValues } from './email.js';

// Socket.io
export { initializeSocket, getSocketIO, emitToTenant, emitToUser, socketConfig } from './socket.js';

// Validate configuration on import
import { validateConfig } from './app.js';

try {
  validateConfig();
} catch (error) {
  console.error('❌ Configuration validation failed:', error);
  if (process.env.NODE_ENV === 'production') {
    process.exit(1);
  }
}