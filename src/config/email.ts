import { SESClient } from '@aws-sdk/client-ses';

/**
 * AWS SES Email Configuration
 * Handles email sending via Amazon SES
 */

const emailConfig = {
  region: process.env.AWS_SES_REGION || 'us-east-1',
  accessKeyId: process.env.AWS_SES_ACCESS_KEY || '',
  secretAccessKey: process.env.AWS_SES_SECRET_KEY || '',
  from: process.env.EMAIL_FROM || 'noreply@yourdomain.com',
  replyTo: process.env.EMAIL_REPLY_TO || process.env.EMAIL_FROM || 'noreply@yourdomain.com',
};

// Check if email is enabled
const isEmailEnabled = process.env.ENABLE_EMAIL !== 'false' && !!emailConfig.accessKeyId && !!emailConfig.secretAccessKey;

// Create SES client only if credentials are provided
let sesClientInstance: SESClient | null = null;

if (isEmailEnabled) {
  try {
    sesClientInstance = new SESClient({
      region: emailConfig.region,
      credentials: {
        accessKeyId: emailConfig.accessKeyId,
        secretAccessKey: emailConfig.secretAccessKey,
      },
    });
  } catch (error) {
    console.error('Failed to initialize AWS SES client:', error);
    if (process.env.NODE_ENV === 'development') {
      console.warn('⚠️ AWS SES client initialization failed. Email features will be disabled.');
    }
  }
} else {
  if (process.env.NODE_ENV === 'development') {
    console.warn('⚠️ AWS SES credentials not configured. Email features will be disabled.');
  }
}

export const sesClient = sesClientInstance;

export const emailConfigValues = {
  ...emailConfig,
  enabled: isEmailEnabled,
  templates: {
    signup: {
      subject: 'Complete Your Signup',
    },
    passwordReset: {
      subject: 'Reset Your Password',
    },
    welcome: {
      subject: 'Welcome to LinkedIn Lead Generation SaaS',
    },
  },
};

export default sesClient;