import rateLimit from "express-rate-limit";

// Skip rate limiting for OPTIONS requests (CORS preflight)
const skipOptions = (req: any) => {
  return req.method === 'OPTIONS';
};

// Default rate limiter - more lenient
export const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10), // 15 minutes default
  limit: parseInt(process.env.RATE_LIMIT_MAX || '1000', 10), // Increased to 1000 requests per window
  skip: skipOptions, // Skip OPTIONS requests
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
  message: {
    success: false,
    message: "Too many requests, try again later.",
  },
});

// Lenient rate limiter for message sending (higher limits)
export const messageLimiter = rateLimit({
  windowMs: parseInt(process.env.MESSAGE_RATE_LIMIT_WINDOW_MS || '60000', 10), // 1 minute default
  limit: parseInt(process.env.MESSAGE_RATE_LIMIT_MAX || '100', 10), // 100 messages per minute
  skip: skipOptions,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many message requests. Please slow down.",
  },
});

// Strict rate limiter for sensitive operations
export const strictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 50, // 50 requests per 15 minutes
  skip: skipOptions,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests for this operation. Please try again later.",
  },
});