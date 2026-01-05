import { UnipileClient } from 'unipile-node-sdk';

/**
 * Unipile Configuration
 * Handles LinkedIn integration via Unipile API
 */

const hasUnipileDSN = !!process.env.UNIPILE_DSN;
const hasUnipileToken = !!process.env.UNIPILE_ACCESS_TOKEN;

if (!hasUnipileDSN) {
  console.warn('⚠️ UNIPILE_DSN environment variable is not set. LinkedIn features will be limited.');
}

if (!hasUnipileToken) {
  console.warn('⚠️ UNIPILE_ACCESS_TOKEN environment variable is not set. LinkedIn features will be limited.');
}

// Initialize Unipile client with dummy values if credentials are missing
let unipileClient: UnipileClient | null = null;

if (hasUnipileDSN && hasUnipileToken) {
  try {
    unipileClient = new UnipileClient(
      process.env.UNIPILE_DSN!,
      process.env.UNIPILE_ACCESS_TOKEN!
    );
  } catch (error) {
    console.error('Failed to initialize Unipile client:', error);
    if (process.env.NODE_ENV === 'development') {
      console.warn('⚠️ Unipile client initialization failed. LinkedIn features will be disabled.');
    }
  }
}

export const unipile = unipileClient;

export const unipileConfig = {
  dsn: process.env.UNIPILE_DSN || '',
  accessToken: process.env.UNIPILE_ACCESS_TOKEN || '',
  webhookUrl: process.env.UNIPILE_WEBHOOK_URL || `${process.env.API_BASE_URL || 'http://localhost:8000'}/webhooks/unipile`,
  timeout: parseInt(process.env.UNIPILE_TIMEOUT || '30000', 10),
  retryAttempts: parseInt(process.env.UNIPILE_RETRY_ATTEMPTS || '3', 10),
  enabled: hasUnipileDSN && hasUnipileToken,
};

export default unipile;