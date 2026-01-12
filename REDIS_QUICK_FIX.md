# Quick Fix: Redis Connection Error

## The Problem

Your app is trying to connect to Redis at `localhost:6379`, which doesn't exist on Render production.

**Current Status:**
- ✅ App is running (won't crash without Redis)
- ❌ Background jobs are disabled (BullMQ workers can't connect)

## Quick Fix (5 minutes)

### Step 1: Create Redis on Render

1. Go to [Render Dashboard](https://dashboard.render.com)
2. Click **"New +"** → **"Redis"**
3. Name it (e.g., `linkedin-saas-redis`)
4. Choose **Free** plan (for testing) or paid plan
5. Click **"Create Redis"**

### Step 2: Copy Redis URL

After creation, you'll see the Redis URL. It looks like:
```
redis://red-xxxxx:6379
```

### Step 3: Add to Environment Variables

1. Go to your **Web Service** settings
2. Click **"Environment"** tab
3. Add/Update:
   - **Key:** `REDIS_URL`
   - **Value:** `redis://red-xxxxx:6379` (your actual URL)
4. Click **"Save Changes"**

### Step 4: Redeploy

- If auto-deploy is enabled, it will redeploy automatically
- Otherwise, click **"Manual Deploy"** → **"Deploy latest commit"**

### Step 5: Verify

Check your logs. You should see:
```
✅ Redis connected
✅ Redis (ioredis) connected
```

Instead of:
```
❌ Redis connection failed...
```

## Alternative: Use Upstash (Free)

If you prefer not to use Render Redis:

1. Sign up at [upstash.com](https://upstash.com) (free tier available)
2. Create a Redis database
3. Copy the connection URL
4. Add it as `REDIS_URL` in Render environment variables
5. Redeploy

## What's Affected Without Redis?

**These DON'T work:**
- Background job processing
- Queue-based scraping
- Automated workflows
- Message queue processing

**These STILL work:**
- All API endpoints
- Direct database operations
- Unipile API calls
- Playwright scraping

## Need More Help?

See `REDIS_SETUP_RENDER.md` for detailed instructions and troubleshooting.
