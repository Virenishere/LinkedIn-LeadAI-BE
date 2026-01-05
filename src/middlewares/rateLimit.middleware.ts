import rateLimit from "express-rate-limit";

export const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 100, // Allow 100 requests per window
  message: {
    success: false,
    message: "Too many requests, try again later.",
  },
});