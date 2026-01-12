# Redis Setup for Render Production

## Current Issue

Your application is trying to connect to Redis at `localhost:6379`, which doesn't exist on Render. The app will continue to work, but **background jobs (BullMQ workers) will not function** without Redis.

## Solution: Set Up Redis on Render

You have several options:

### Option 1: Render Redis (Recommended - Easiest)

1. **Create a Redis instance on Render:**
   - Go to your Render dashboard
   - Click "New +" → "Redis"
   - Choose a name (e.g., `linkedin-saas-redis`)
   - Select a plan (Free tier available for testing)
   - Click "Create Redis"

2. **Get the Redis connection URL:**
   - After creation, Render will show you the `Redis URL`
   - It will look like: `redis://red-xxxxx:6379` or `rediss://red-xxxxx:6379`

3. **Add Redis URL to your Web Service:**
   - Go to your Web Service settings
   - Navigate to "Environment" tab
   - Add/Update the `REDIS_URL` environment variable:
     ```
     REDIS_URL=redis://red-xxxxx:6379
     ```
   - Or if it requires a password:
     ```
     REDIS_URL=redis://default:password@red-xxxxx:6379
     ```

4. **Redeploy your service** (or it will auto-redeploy if auto-deploy is enabled)

### Option 2: Upstash Redis (Free Tier Available)

1. **Sign up at [Upstash.com](https://upstash.com/)**
2. **Create a Redis database:**
   - Choose "Global" or "Regional"
   - Select a region close to your Render service
   - Click "Create"
3. **Copy the Redis URL:**
   - It will look like: `redis://default:xxxxx@xxxxx.upstash.io:6379`
4. **Add to Render environment variables:**
   - In your Web Service → Environment
   - Add: `REDIS_URL=redis://default:xxxxx@xxxxx.upstash.io:6379`
5. **Redeploy**

### Option 3: Redis Cloud (Free Tier Available)

1. **Sign up at [Redis.com/cloud](https://redis.com/try-free/)**
2. **Create a database**
3. **Copy the connection URL**
4. **Add to Render environment variables**
5. **Redeploy**

### Option 4: AWS ElastiCache / Other Cloud Providers

If you're using AWS or other cloud providers, set up Redis there and use the connection URL.

## Verify Redis is Working

After setting up Redis and redeploying, check your logs. You should see:

```
✅ Redis connected
✅ Redis (ioredis) connected
```

Instead of:
```
❌ Redis connection failed. Retrying in background...
```

## What Happens Without Redis?

**The app will still work**, but these features will be disabled:
- ❌ Background job processing (BullMQ workers)
- ❌ Queue-based scraping
- ❌ Automated search automation
- ❌ Message queue processing
- ❌ Connection automation
- ❌ Enrichment workers

**These will still work:**
- ✅ API endpoints
- ✅ Direct database operations
- ✅ Unipile API calls
- ✅ Playwright scraping (if configured)

## Current Configuration

Your app is already configured to:
- ✅ Use `REDIS_URL` environment variable
- ✅ Handle Redis connection failures gracefully (won't crash)
- ✅ Retry connections automatically
- ✅ Log errors only once to avoid spam

## Quick Test

After setting up Redis, you can test the connection by checking your Render logs. The workers should start successfully:

```
[Search Automation Worker] Worker started
[Scraper Worker] Worker started
[Message Worker] Worker started
```

## Environment Variable Format

The `REDIS_URL` should be in one of these formats:

```
# Basic (no password)
redis://hostname:6379

# With password
redis://default:password@hostname:6379

# With database number
redis://hostname:6379/0

# TLS/SSL (Upstash, Redis Cloud)
rediss://default:password@hostname:6379
```

## Troubleshooting

### Still seeing connection errors?

1. **Check the Redis URL format** - Make sure it's correct
2. **Verify Redis is running** - Check your Redis provider's dashboard
3. **Check firewall/network** - Some providers require IP whitelisting
4. **Check logs** - Look for specific error messages

### Redis connection works but workers don't start?

- Check that BullMQ workers are enabled in your code
- Verify worker files are being loaded
- Check for any other errors in the logs

## Next Steps

1. ✅ Choose a Redis provider (Render Redis recommended for simplicity)
2. ✅ Create Redis instance
3. ✅ Copy connection URL
4. ✅ Add `REDIS_URL` to Render environment variables
5. ✅ Redeploy service
6. ✅ Verify connection in logs

---

**Note:** The application is designed to work without Redis, but background jobs require it. For production use, Redis is recommended.
