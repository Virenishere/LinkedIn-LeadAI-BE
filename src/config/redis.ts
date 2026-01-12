import { ConnectionOptions } from 'bullmq';

/**
 * Redis Configuration
 * Handles Redis connection for BullMQ queues and caching
 * 
 * Note: BullMQ uses ioredis internally. For direct Redis operations,
 * install ioredis: npm install ioredis @types/ioredis
 */

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

// Parse Redis URL
const parseRedisUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    return {
      host: parsed.hostname,
      port: parseInt(parsed.port || '6379', 10),
      password: parsed.password || undefined,
      db: parsed.pathname ? parseInt(parsed.pathname.slice(1), 10) : 0,
    };
  } catch {
    return {
      host: 'localhost',
      port: 6379,
      password: undefined,
      db: 0,
    };
  }
};

const redisConfig = parseRedisUrl(redisUrl);

// Track if we've already logged the Redis connection error
let redisErrorLogged = false;
let redisConnected = false;

// Create Redis connection for BullMQ
export const redisConnection: ConnectionOptions = {
  host: redisConfig.host,
  port: redisConfig.port,
  password: redisConfig.password,
  db: redisConfig.db,
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  enableOfflineQueue: false,
  retryStrategy: (times: number) => {
    // Log only once when Redis is not available
    if (!redisErrorLogged && times === 1) {
      console.error('❌ Redis connection failed. Retrying in background...');
      console.error(`   Redis URL: ${redisConfig.host}:${redisConfig.port}`);
      
      // Detect production environment (Render, Heroku, etc.)
      const isProduction = process.env.NODE_ENV === 'production' || 
                          process.env.RENDER === 'true' ||
                          process.env.RENDER_SERVICE_ID ||
                          process.env.DYNO || // Heroku
                          redisConfig.host !== 'localhost' && redisConfig.host !== '127.0.0.1';
      
      // Provide different hints based on environment
      if (isProduction) {
        console.error('   🌐 Production Environment Detected');
        console.error('   📝 Action Required: Set REDIS_URL environment variable');
        console.error('   💡 Options:');
        console.error('      1. Render Redis: Dashboard → New → Redis');
        console.error('      2. Upstash: https://upstash.com (Free tier available)');
        console.error('      3. Redis Cloud: https://redis.com/try-free/');
        console.error('   📖 See REDIS_SETUP_RENDER.md for detailed instructions');
      } else {
        console.error('   💻 Local Development');
        console.error('   💡 Start Redis with:');
        console.error('      - "docker start redis-server"');
        console.error('      - "redis-server"');
        console.error('      - Or set REDIS_URL environment variable');
      }
      
      redisErrorLogged = true;
    }
    const delay = Math.min(times * 1000, 30000); // Max 30 second delay between retries
    return delay;
  },
};

// Reset error logged flag when connection is successful
export function onRedisConnected() {
  if (!redisConnected) {
    console.log('✅ Redis connected');
    redisConnected = true;
    redisErrorLogged = false; // Reset so we log again if disconnected later
  }
}

export function onRedisDisconnected() {
  if (redisConnected) {
    console.log('⚠️ Redis disconnected');
    redisConnected = false;
  }
}

// Optional: IORedis instance for direct Redis operations (caching, etc.)
// Lazy initialization - only creates instance when needed
let redisInstance: any = null;
let ioredisErrorLogged = false;

/**
 * Get Redis instance for direct operations
 * Returns null if ioredis is not installed
 */
export async function getRedis() {
  if (redisInstance) {
    return redisInstance;
  }

  try {
    const { default: IORedis } = await import('ioredis');
    
    redisInstance = new IORedis({
      host: redisConfig.host,
      port: redisConfig.port,
      ...(redisConfig.password && { password: redisConfig.password }),
      db: redisConfig.db,
      lazyConnect: true,
    });

    // Redis connection event handlers - log only once
    redisInstance.on('connect', () => {
      console.log('✅ Redis (ioredis) connected');
      ioredisErrorLogged = false;
    });

    redisInstance.on('error', (err: Error) => {
      if (!ioredisErrorLogged) {
        console.error('❌ Redis (ioredis) connection error:', err.message);
        ioredisErrorLogged = true;
      }
    });

    redisInstance.on('close', () => {
      console.log('⚠️ Redis (ioredis) connection closed');
    });

    // Connect to Redis
    redisInstance.connect().catch((err: Error) => {
      if (!ioredisErrorLogged) {
        console.error('❌ Failed to connect to Redis (ioredis):', err.message);
        ioredisErrorLogged = true;
      }
    });

    return redisInstance;
  } catch (error) {
    // ioredis not installed - that's okay, BullMQ will handle Redis connections
    if (process.env.NODE_ENV === 'development') {
      console.warn('⚠️ ioredis not installed. Direct Redis operations unavailable.');
      console.warn('   Install with: npm install ioredis @types/ioredis');
    }
    return null;
  }
}

// For backward compatibility, export a getter
export const redis = {
  get: getRedis,
};

export const redisConfigValues = {
  url: redisUrl,
  host: redisConfig.host,
  port: redisConfig.port,
  db: redisConfig.db,
  keyPrefix: process.env.REDIS_KEY_PREFIX || 'linkedin_saas:',
  defaultTTL: parseInt(process.env.REDIS_DEFAULT_TTL || '3600', 10), // 1 hour
};

export default redisConnection;