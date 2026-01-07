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
    // Normalize DSN: add https:// if missing
    let normalizedDsn = process.env.UNIPILE_DSN!;
    if (!normalizedDsn.startsWith('http://') && !normalizedDsn.startsWith('https://')) {
      normalizedDsn = `https://${normalizedDsn}`;
    }
    // Remove trailing slash if present
    normalizedDsn = normalizedDsn.replace(/\/$/, '');
    
    console.log('🔧 Initializing Unipile client with DSN:', normalizedDsn.replace(/\/\/.*@/, '//***@')); // Hide credentials in logs
    
    unipileClient = new UnipileClient(
      normalizedDsn,
      process.env.UNIPILE_ACCESS_TOKEN!
    );
    console.log('✅ Unipile client initialized successfully');
  } catch (error) {
    console.error('❌ Failed to initialize Unipile client:', error);
    if (process.env.NODE_ENV === 'development') {
      console.warn('⚠️ Unipile client initialization failed. LinkedIn features will be disabled.');
    }
  }
}

export const unipile = unipileClient;

// Normalize DSN for config (add https:// if missing)
let normalizedDsn = process.env.UNIPILE_DSN || '';
if (normalizedDsn && !normalizedDsn.startsWith('http://') && !normalizedDsn.startsWith('https://')) {
  normalizedDsn = `https://${normalizedDsn}`;
}
normalizedDsn = normalizedDsn.replace(/\/$/, ''); // Remove trailing slash

export const unipileConfig = {
  dsn: normalizedDsn,
  accessToken: process.env.UNIPILE_ACCESS_TOKEN || '',
  webhookUrl: process.env.UNIPILE_WEBHOOK_URL || `${process.env.API_BASE_URL || 'http://localhost:8000'}/webhooks/unipile`,
  timeout: parseInt(process.env.UNIPILE_TIMEOUT || '30000', 10),
  retryAttempts: parseInt(process.env.UNIPILE_RETRY_ATTEMPTS || '3', 10),
  enabled: hasUnipileDSN && hasUnipileToken,
};

export default unipile;