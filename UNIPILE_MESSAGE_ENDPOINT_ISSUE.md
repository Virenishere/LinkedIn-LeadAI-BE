# Unipile Message Endpoint 404 Issue

## Problem

The endpoint `/api/v1/linkedin/message` is returning 404:
```
Cannot POST /api/v1/linkedin/message
Error: Not Found
Status Code: 404
```

## Analysis

The LinkedIn service (`linkedin.service.ts`) uses the same endpoint `/api/v1/linkedin/message` and it should work. However, we're getting 404, which suggests:

1. **The endpoint might not exist** in Unipile's current API
2. **The API structure has changed** - Unipile may have updated their endpoints
3. **Different API version** - Maybe we need `/api/v2/` instead of `/api/v1/`
4. **Authentication issue** - The endpoint might require different auth

## Current Status

- ✅ Unipile SDK is initialized
- ✅ Account ID is valid: `w6RCf9xIQFapgm2DOLBwNA`
- ✅ Access token is configured
- ❌ Endpoint `/api/v1/linkedin/message` returns 404

## Solutions to Try

### 1. Check Unipile SDK Documentation

The Unipile Node.js SDK (v1.9.3) should have methods for sending messages. Check:
- SDK documentation
- SDK source code
- Example usage

### 2. Try Different Endpoint Formats

I've updated the code to try these endpoints:
- `/api/v1/messages`
- `/api/v1/conversations/{id}/messages`
- `/api/v1/linkedin/message`
- `/api/v1/accounts/{id}/messages`
- `/api/v1/accounts/{id}/conversations/{id}/messages`

### 3. Use Unipile SDK Methods

The code now tries these SDK methods:
- `unipile.message.send()`
- `unipile.sendMessage()`
- `unipile.linkedin.message.send()`
- `unipile.account.sendMessage()`
- `unipile.messaging.send()`
- `unipile.conversation.sendMessage()`

### 4. Check Unipile Dashboard/API Docs

1. Log into Unipile dashboard
2. Check API documentation
3. Verify the correct endpoint for sending messages
4. Check if your plan includes messaging features

### 5. Contact Unipile Support

If none of the above work:
- Contact Unipile support
- Ask for the correct endpoint to send messages
- Verify your account has messaging permissions
- Check if there are any API changes

## Debug Steps

1. **Check SDK object structure:**
   ```javascript
   console.log('Unipile SDK keys:', Object.keys(unipile));
   ```

2. **Try the debug endpoint:**
   ```bash
   GET /api/v1/messages/chat/4qI0IZtWW3u_ZCERScBExQ/info
   ```
   This will show what conversation_id format Unipile expects.

3. **Check webhook events:**
   ```sql
   SELECT payload->>'conversation_id' as conversation_id,
          payload->>'chat_id' as chat_id,
          payload->>'thread_id' as thread_id
   FROM "WebhookEvent"
   WHERE source = 'UNIPILE'
   ORDER BY "createdAt" DESC
   LIMIT 10;
   ```

4. **Test with curl:**
   ```bash
   curl -X POST https://api13.unipile.com:14387/api/v1/linkedin/message \
     -H "X-API-KEY: YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "account_id": "w6RCf9xIQFapgm2DOLBwNA",
       "conversation_id": "4qI0IZtWW3u_ZCERScBExQ",
       "text": "Test message"
     }'
   ```

## Next Steps

1. ✅ Updated code to try multiple endpoints
2. ✅ Added better SDK method detection
3. ⚠️ Need to verify correct Unipile API endpoint
4. ⚠️ May need to check Unipile documentation
5. ⚠️ May need to contact Unipile support

## Recommendation

**The most likely issue is that the Unipile API endpoint has changed or doesn't exist.** 

Please:
1. Check Unipile's current API documentation
2. Verify the correct endpoint for sending messages
3. Check if your Unipile plan includes messaging features
4. Contact Unipile support if needed

---

**Last Updated**: 2026-01-06  
**Status**: ⚠️ Endpoint returns 404 - Need to verify correct Unipile API endpoint
