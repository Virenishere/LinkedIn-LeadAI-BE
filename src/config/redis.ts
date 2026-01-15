import { ConnectionOptions } from 'bullmq';

/**
 * Redis Configuration
 * Handles Redis connection for BullMQ queues and caching
 * 
 * Note: BullMQ uses ioredis internally. For direct Redis operations,
 * install ioredis: npm install ioredis @types/ioredis
 */

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

// Parse Redis URL - handles both full URLs and hostname:port format
const parseRedisUrl = (url: string) => {
  try {
    // If URL doesn't have protocol, add redis:// prefix
    let urlToParse = url;
    if (!url.includes('://')) {
      // Check if it's AWS ElastiCache (needs TLS)
      if (url.includes('.cache.amazonaws.com')) {
        urlToParse = `rediss://${url}`;
      } else {
        urlToParse = `redis://${url}`;
      }
    }
    
    const parsed = new URL(urlToParse);
    const isAwsElastiCache = parsed.hostname.includes('.cache.amazonaws.com');
    const isTls = parsed.protocol === 'rediss:' || isAwsElastiCache;
    
    return {
      host: parsed.hostname,
      port: parseInt(parsed.port || '6379', 10),
      password: parsed.password || undefined,
      db: parsed.pathname ? parseInt(parsed.pathname.slice(1), 10) : 0,
      tls: isTls,
      isAwsElastiCache,
    };
  } catch (error) {
    console.error('❌ Failed to parse Redis URL:', url, error);
    return {
      host: 'localhost',
      port: 6379,
      password: undefined,
      db: 0,
      tls: false,
      isAwsElastiCache: false,
    };
  }
};

const redisConfig = parseRedisUrl(redisUrl);

// Detect AWS App Runner environment
const isAwsAppRunner = process.env.AWS_EXECUTION_ENV === 'AWS_ECS_FARGATE' || 
                       process.env.AWS_REGION !== undefined && 
                       process.env.AWS_EXECUTION_ENV !== undefined ||
                       process.env.APP_RUNNER_SERVICE !== undefined ||
                       process.cwd().includes('/aws/apprunner');

// Detect if we're in AWS (App Runner, ElastiCache, or other AWS services)
const isAwsEnvironment = isAwsAppRunner || redisConfig.isAwsElastiCache || 
                         process.env.AWS_REGION !== undefined;

// Track if we've already logged the Redis connection error
let redisErrorLogged = false;
let redisConnected = false;

// Create Redis connection for BullMQ
// Note: BullMQ requires maxRetriesPerRequest to be null
export const redisConnection: ConnectionOptions = {
  host: redisConfig.host,
  port: redisConfig.port,
  password: redisConfig.password,
  db: redisConfig.db,
  maxRetriesPerRequest: null, // BullMQ requires this to be null - it handles retries internally
  enableReadyCheck: true,
  enableOfflineQueue: true, // Allow queueing commands when Redis is temporarily unavailable
  // AWS ElastiCache and TLS settings
  ...(redisConfig.tls && {
    tls: redisConfig.isAwsElastiCache ? {
      // AWS ElastiCache Serverless requires TLS with SNI
      rejectUnauthorized: false,
      servername: redisConfig.host, // SNI support for AWS ElastiCache
      checkServerIdentity: () => undefined, // Skip hostname verification for AWS
    } : {},
  }),
  // Connection timeout settings - longer for AWS environments (App Runner, ElastiCache, etc.)
  // AWS App Runner may have network latency, so we use longer timeouts
  connectTimeout: isAwsEnvironment ? 90000 : 10000, // 90 seconds for AWS, 10 for local
  commandTimeout: isAwsEnvironment ? 30000 : 10000, // 30 seconds for AWS, 10 for local (increased from 5s)
  lazyConnect: false,
  keepAlive: 30000, // Enable keepalive for all environments
  family: 4, // Force IPv4 for AWS environments
  retryStrategy: (times: number) => {
    // Log only once when Redis is not available
    if (!redisErrorLogged && times === 1) {
      console.error('❌ Redis connection failed. Retrying in background...');
      console.error(`   Redis URL: ${redisConfig.host}:${redisConfig.port}`);
      
      if (isAwsAppRunner) {
        console.error('   ☁️ AWS App Runner Environment Detected');
        console.error('   ⏱️ Using extended connection timeouts (90s) for network latency');
      }
      
      // Detect production environment (Render, Heroku, AWS, etc.)
      const isProduction = process.env.NODE_ENV === 'production' || 
                          process.env.RENDER === 'true' ||
                          process.env.RENDER_SERVICE_ID ||
                          process.env.DYNO || // Heroku
                          isAwsEnvironment ||
                          redisConfig.host !== 'localhost' && redisConfig.host !== '127.0.0.1';
      
      // Provide different hints based on environment
      if (redisConfig.isAwsElastiCache) {
        const isLocalDev = process.env.NODE_ENV !== 'production' && 
                          !process.env.RENDER && 
                          !process.env.RENDER_SERVICE_ID &&
                          !process.env.DYNO;
        
        console.error('   ☁️ AWS ElastiCache Detected');
        console.error(`   📍 Current endpoint: ${redisConfig.host}:${redisConfig.port}`);
        
        if (isLocalDev) {
          console.error('');
          console.error('   ⚠️  LOCAL DEVELOPMENT DETECTED');
          console.error('   AWS ElastiCache is only accessible from within AWS VPC.');
          console.error('   You cannot connect to it directly from your local machine.');
          console.error('');
          console.error('   💡 Solutions for Local Development:');
          console.error('      1. Use Local Redis (Recommended):');
          console.error('         - Unset REDIS_URL or set: REDIS_URL=redis://localhost:6379');
          console.error('         - Start local Redis: docker run -d -p 6379:6379 redis:latest');
          console.error('');
          console.error('      2. SSH Tunnel (if you have EC2 access):');
          console.error('         ssh -L 6379:your-elasticache-endpoint:6379 user@your-ec2-instance');
          console.error('         Then use: REDIS_URL=redis://localhost:6379');
          console.error('');
          console.error('      3. AWS Systems Manager Session Manager:');
          console.error('         aws ssm start-session --target <instance-id> \\');
          console.error('           --document-name AWS-StartPortForwardingSession \\');
          console.error('           --parameters "portNumber=6379,localPortNumber=6379"');
          console.error('');
          console.error('      4. Use Public Redis Service for Dev:');
          console.error('         - Upstash (free tier): https://upstash.com');
          console.error('         - Redis Cloud (free tier): https://redis.com/try-free/');
        } else {
          console.error('   🔍 Troubleshooting Steps:');
          console.error('      1. Verify REDIS_URL format: rediss://hostname:port');
          console.error('      2. Check Security Groups: Allow inbound on port 6379 from your app');
          console.error('      3. Verify VPC/Network: App must be in same VPC or have network access');
          console.error('      4. Test connectivity: telnet hostname 6379');
          console.error('      5. Check ElastiCache cluster status in AWS Console');
        }
      } else if (isProduction) {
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
      // AWS ElastiCache and TLS settings
      ...(redisConfig.tls && {
        tls: redisConfig.isAwsElastiCache ? {
          // AWS ElastiCache Serverless requires TLS with SNI
          rejectUnauthorized: false,
          servername: redisConfig.host, // SNI support for AWS ElastiCache
          checkServerIdentity: () => undefined, // Skip hostname verification for AWS
        } : {},
      }),
      // Connection timeout settings - longer for AWS ElastiCache
      connectTimeout: redisConfig.isAwsElastiCache ? 60000 : 10000, // 60 seconds for AWS, 10 for local
      commandTimeout: redisConfig.isAwsElastiCache ? 30000 : 5000, // 30 seconds for AWS, 5 for local
      keepAlive: redisConfig.isAwsElastiCache ? 30000 : undefined, // 30 seconds for AWS
      family: 4, // Force IPv4 for AWS ElastiCache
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