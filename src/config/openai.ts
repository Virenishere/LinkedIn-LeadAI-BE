import OpenAI from 'openai';

/**
 * OpenAI/DeepSeek Configuration
 * Handles AI services for profile analysis and message generation
 */

// Support both OpenAI and DeepSeek
const isDeepSeek = process.env.AI_PROVIDER === 'DEEPSEEK' || !!process.env.DEEPSEEK_API_KEY;

// Validate required API keys
const hasOpenAIKey = !!process.env.OPENAI_API_KEY;
const hasDeepSeekKey = !!process.env.DEEPSEEK_API_KEY;

if (!hasOpenAIKey && !hasDeepSeekKey) {
  console.warn('⚠️ Neither OPENAI_API_KEY nor DEEPSEEK_API_KEY is set. AI features will be disabled.');
}

if (isDeepSeek && !hasDeepSeekKey) {
  console.warn('⚠️ AI_PROVIDER set to DEEPSEEK but DEEPSEEK_API_KEY is not set. AI features will be disabled.');
}

if (!isDeepSeek && !hasOpenAIKey) {
  console.warn('⚠️ OPENAI_API_KEY is not set. AI features will be disabled.');
}

const baseURL = isDeepSeek
  ? process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'
  : undefined;

const apiKey = isDeepSeek 
  ? (process.env.DEEPSEEK_API_KEY || 'dummy-key')
  : (process.env.OPENAI_API_KEY || 'dummy-key');

// Create OpenAI client (will work with DeepSeek-compatible API as well)
let openaiClient: OpenAI | null = null;

try {
  openaiClient = new OpenAI({
    apiKey,
    baseURL,
  });
} catch (error) {
  console.error('Failed to initialize OpenAI client:', error);
}

export const openai = openaiClient;

export const aiConfig = {
  provider: isDeepSeek ? ('DEEPSEEK' as const) : ('OPENAI' as const),
  model: process.env.AI_MODEL || (isDeepSeek ? 'deepseek-chat' : 'gpt-4o-mini'),
  temperature: parseFloat(process.env.AI_TEMPERATURE || '0.7'),
  maxTokens: parseInt(process.env.AI_MAX_TOKENS || '2000', 10),
  timeout: parseInt(process.env.AI_TIMEOUT || '60000', 10),
  retryAttempts: parseInt(process.env.AI_RETRY_ATTEMPTS || '3', 10),
  enabled: (isDeepSeek && hasDeepSeekKey) || (!isDeepSeek && hasOpenAIKey),
};

export default openai;
