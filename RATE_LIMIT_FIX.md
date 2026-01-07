# Rate Limiting & JWT Token Fix

## Issues Fixed

### 1. ✅ Rate Limiting (429 Too Many Requests)

**Problem:**
- Global rate limit was too restrictive (100 requests per 15 minutes)
- OPTIONS requests (CORS preflight) were counting toward rate limits
- Message sending had the same strict limits as other endpoints

**Solution:**
- ✅ Increased global rate limit to **1000 requests per 15 minutes** (10x increase)
- ✅ **OPTIONS requests are now skipped** (don't count toward limits)
- ✅ Created separate **lenient rate limiter for message routes** (100 messages per minute)
- ✅ Made rate limits configurable via environment variables

### 2. ✅ JWT Token Expiration

**Problem:**
- Refresh token expiration was hardcoded to `'7d'` instead of using env variable
- Access token was using wrong env variable name

**Solution:**
- ✅ Refresh token now uses `REFRESH_TOKEN_EXPIRES_IN` from environment
- ✅ Access token properly uses `ACCESS_TOKEN_EXPIRES_IN` from environment
- ✅ Both support multiple env variable names for backward compatibility

---

## Changes Made

### Files Modified:

1. **`src/middlewares/rateLimit.middleware.ts`**
   - Increased global limit from 100 to 1000 requests per 15 minutes
   - Added `skipOptions` function to skip OPTIONS requests
   - Created `messageLimiter` for message routes (100 per minute)
   - Created `strictLimiter` for sensitive operations
   - Made limits configurable via environment variables

2. **`src/modules/messages/message.routes.ts`**
   - Added `messageLimiter` middleware for message routes
   - Message routes now have higher limits (100 per minute)

3. **`src/utils/auth.ts`**
   - Fixed refresh token to use `REFRESH_TOKEN_EXPIRES_IN` env variable
   - Added support for multiple env variable names (backward compatible)
   - Access token now properly reads from environment

4. **`.env`**
   - Added rate limiting configuration:
     ```
     RATE_LIMIT_WINDOW_MS=900000
     RATE_LIMIT_MAX=1000
     MESSAGE_RATE_LIMIT_WINDOW_MS=60000
     MESSAGE_RATE_LIMIT_MAX=100
     ```

5. **`.env.example`**
   - Updated with new rate limiting variables and documentation

---

## New Rate Limits

### Global Rate Limiter (All Routes)
- **Window**: 15 minutes (900,000 ms)
- **Limit**: 1000 requests per window
- **OPTIONS requests**: Skipped (don't count)

### Message Rate Limiter (Message Routes Only)
- **Window**: 1 minute (60,000 ms)
- **Limit**: 100 messages per minute
- **OPTIONS requests**: Skipped

### Strict Rate Limiter (Sensitive Operations)
- **Window**: 15 minutes
- **Limit**: 50 requests per window
- **Use case**: Login, password reset, etc.

---

## JWT Token Configuration

### Environment Variables:

```env
# Access Token (default: 7 days)
ACCESS_TOKEN_EXPIRES_IN="7d"

# Refresh Token (default: 7 days)
REFRESH_TOKEN_EXPIRES_IN="7d"
```

### Supported Formats:
- `7d` - 7 days
- `14d` - 14 days
- `30d` - 30 days
- `1h` - 1 hour
- `24h` - 24 hours
- `3600` - 3600 seconds
- Any valid `ms` format

### Backward Compatibility:
The code supports both naming conventions:
- `JWT_ACCESS_TOKEN_SECRET` or `ACCESS_TOKEN_SECRET`
- `JWT_REFRESH_TOKEN_SECRET` or `REFRESH_TOKEN_SECRET`

---

## How to Apply

### Step 1: Update Environment Variables

Add to your `.env` file:

```env
# Rate Limiting
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX=1000
MESSAGE_RATE_LIMIT_WINDOW_MS=60000
MESSAGE_RATE_LIMIT_MAX=100

# JWT Token Expiration (already set, but verify)
ACCESS_TOKEN_EXPIRES_IN=7d
REFRESH_TOKEN_EXPIRES_IN=7d
```

### Step 2: Restart Server

```bash
npm run dev
```

### Step 3: Test

Try sending messages - you should no longer get 429 errors for normal usage.

---

## Testing

### Test Rate Limits:

```bash
# Test message endpoint (should allow 100 per minute)
for i in {1..50}; do
  curl -X POST http://localhost:8000/api/v1/messages/send \
    -H "Authorization: Bearer YOUR_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"chatId":"test","message":"test"}'
done
```

### Test OPTIONS Requests:

```bash
# OPTIONS requests should not count toward rate limits
curl -X OPTIONS http://localhost:8000/api/v1/messages/send \
  -H "Origin: http://localhost:3000" \
  -H "Access-Control-Request-Method: POST"
```

---

## Customization

### Increase Message Rate Limit:

Edit `.env`:
```env
MESSAGE_RATE_LIMIT_MAX=200  # 200 messages per minute
```

### Increase Global Rate Limit:

Edit `.env`:
```env
RATE_LIMIT_MAX=2000  # 2000 requests per 15 minutes
```

### Change Token Expiration:

Edit `.env`:
```env
ACCESS_TOKEN_EXPIRES_IN=14d  # 14 days
REFRESH_TOKEN_EXPIRES_IN=30d  # 30 days
```

---

## Monitoring

### Check Rate Limit Headers:

Rate limit information is included in response headers:
- `RateLimit-Limit`: Maximum requests allowed
- `RateLimit-Remaining`: Requests remaining in window
- `RateLimit-Reset`: Time when limit resets

### Example Response Headers:

```
RateLimit-Limit: 1000
RateLimit-Remaining: 999
RateLimit-Reset: 1640000000
```

---

## Troubleshooting

### Still Getting 429 Errors?

1. **Check your rate limit settings:**
   ```bash
   echo $RATE_LIMIT_MAX
   echo $MESSAGE_RATE_LIMIT_MAX
   ```

2. **Verify OPTIONS requests are skipped:**
   - Check server logs - OPTIONS requests shouldn't increment counters

3. **Check if you're hitting message limits:**
   - Message routes have separate limits (100 per minute)
   - If sending many messages quickly, you might hit this limit

4. **Increase limits if needed:**
   - Edit `.env` file with higher values
   - Restart server

### Token Still Expiring Too Quickly?

1. **Verify environment variables:**
   ```bash
   echo $ACCESS_TOKEN_EXPIRES_IN
   echo $REFRESH_TOKEN_EXPIRES_IN
   ```

2. **Check token expiration in JWT:**
   - Decode your JWT token at jwt.io
   - Check the `exp` field

3. **Restart server after changing env vars:**
   - Environment variables are read at startup
   - Changes require server restart

---

## Summary

✅ **Rate Limits Increased**: 100 → 1000 requests per 15 minutes  
✅ **OPTIONS Requests Skipped**: CORS preflight no longer counts  
✅ **Message Limits**: 100 messages per minute (separate from global)  
✅ **JWT Token Expiration Fixed**: Now properly uses environment variables  
✅ **Configurable**: All limits can be adjusted via `.env` file  

**Result**: No more 429 errors for normal usage, and tokens properly respect 7-day expiration!

---

**Last Updated**: 2026-01-06
