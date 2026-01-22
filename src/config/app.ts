import 'dotenv/config';

/**
 * Application Configuration
 * Centralized app settings and environment variables
 */

export const appConfig = {
  // Server
  port: parseInt(process.env.PORT || '8000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  apiBaseUrl: process.env.API_BASE_URL || 'http://localhost:8000',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:3000',
  
  // JWT
  jwt: {
    // SECURITY: In production, these MUST be set via environment variables
    // Weak defaults are only allowed in development mode
    get accessTokenSecret() {
      const secret = process.env.JWT_ACCESS_TOKEN_SECRET;
      if (!secret) {
        if (process.env.NODE_ENV === 'production') {
          throw new Error('JWT_ACCESS_TOKEN_SECRET is required in production. Set it via environment variable.');
        }
        console.warn('⚠️ Using weak default JWT access secret. Set JWT_ACCESS_TOKEN_SECRET in production!');
        return 'dev_access_secret_change_in_production';
      }
      return secret;
    },
    get refreshTokenSecret() {
      const secret = process.env.JWT_REFRESH_TOKEN_SECRET;
      if (!secret) {
        if (process.env.NODE_ENV === 'production') {
          throw new Error('JWT_REFRESH_TOKEN_SECRET is required in production. Set it via environment variable.');
        }
        console.warn('⚠️ Using weak default JWT refresh secret. Set JWT_REFRESH_TOKEN_SECRET in production!');
        return 'dev_refresh_secret_change_in_production';
      }
      return secret;
    },
    accessTokenExpiresIn: process.env.ACCESS_TOKEN_EXPIRES_IN || '7d',
    refreshTokenExpiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN || '7d',
  },
  
  // Security
  security: {
    bcryptSaltRounds: parseInt(process.env.BCRYPT_SALT_ROUNDS || '10', 10),
    rateLimitWindowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10), // 15 minutes
    rateLimitMax: parseInt(process.env.RATE_LIMIT_MAX || '100', 10),
    corsOrigins: process.env.CORS_ORIGINS?.split(',') || ['http://localhost:3000'],
  },
  
  // Database
  database: {
    url: process.env.DATABASE_URL || '',
    poolSize: parseInt(process.env.DATABASE_POOL_SIZE || '10', 10),
    connectionTimeout: parseInt(process.env.DATABASE_CONNECTION_TIMEOUT || '10000', 10),
  },
  
  // Email (AWS SES)
  email: {
    from: process.env.EMAIL_FROM || 'noreply@yourdomain.com',
    region: process.env.AWS_SES_REGION || 'us-east-1',
    accessKeyId: process.env.AWS_SES_ACCESS_KEY || '',
    secretAccessKey: process.env.AWS_SES_SECRET_KEY || '',
  },
  
  // Logging
  logging: {
    level: process.env.LOG_LEVEL || 'info',
    format: process.env.LOG_FORMAT || 'json',
  },
  
  // Feature Flags
  features: {
    enableWebhooks: process.env.ENABLE_WEBHOOKS !== 'false',
    enableEmail: process.env.ENABLE_EMAIL !== 'false',
    enableAnalytics: process.env.ENABLE_ANALYTICS !== 'false',
  },
  
  // Automation Settings
  automation: {
    defaultConnectionDelayMin: parseInt(process.env.DEFAULT_CONNECTION_DELAY_MIN || '180', 10), // 3 min
    defaultConnectionDelayMax: parseInt(process.env.DEFAULT_CONNECTION_DELAY_MAX || '300', 10), // 5 min
    dailyConnectionLimit: parseInt(process.env.DAILY_CONNECTION_LIMIT || '15', 10),
    message1DelayDays: parseInt(process.env.MESSAGE_1_DELAY_DAYS || '0', 10),
    message2DelayDays: parseInt(process.env.MESSAGE_2_DELAY_DAYS || '3', 10),
    message3DelayDays: parseInt(process.env.MESSAGE_3_DELAY_DAYS || '7', 10),
  },
} as const;

// Validate required environment variables
export function validateConfig() {
  const required = [
    'DATABASE_URL',
    'JWT_ACCESS_TOKEN_SECRET',
    'JWT_REFRESH_TOKEN_SECRET',
  ];

  const missing = required.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  if (appConfig.nodeEnv === 'production') {
    const productionRequired = [
      'STRIPE_SECRET_KEY',
      'AWS_SES_ACCESS_KEY',
      'AWS_SES_SECRET_KEY',
    ];

    const missingProd = productionRequired.filter((key) => !process.env[key]);

    if (missingProd.length > 0) {
      console.warn(`⚠️ Missing production environment variables: ${missingProd.join(', ')}`);
    }
  }
}

export default appConfig;