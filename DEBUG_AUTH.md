# Debugging Authentication Issues

## Problem: "User not found. Please login again."

This error occurs when:
1. You have an old JWT token that doesn't include `tenantId` and `email`
2. The middleware tries to fetch your user from the database
3. Your user ID doesn't exist in the database

## Solutions:

### Option 1: Log out and log back in (Recommended)
1. Clear your browser's localStorage:
   ```javascript
   localStorage.removeItem("accessToken");
   ```
2. Log out from the application
3. Log back in to get a fresh token with all required fields

### Option 2: Check if your user exists in the database

Run this query in your database:
```sql
SELECT id, email, "tenantId", role FROM "User" LIMIT 10;
```

If your user doesn't exist, you need to:
- Create a new account, or
- Restore the user in the database

### Option 3: Verify your token

Check what's in your token by decoding it at https://jwt.io

The token should contain:
- `sub`: Your user ID
- `role`: Your role (OWNER, ADMIN, OPERATOR)
- `tenantId`: Your tenant ID
- `email`: Your email

If `tenantId` or `email` are missing, you need to log in again.

## How to check backend logs:

When you click "Connect LinkedIn", check your backend console. You should see logs like:
```
[auth.middleware] Token payload: { sub: '...', role: '...', hasTenantId: true/false, hasEmail: true/false }
[auth.middleware] Token missing tenantId/email, fetching from database for user: ...
[auth.middleware] User not found in database: ...
```

This will tell you exactly what's wrong.
