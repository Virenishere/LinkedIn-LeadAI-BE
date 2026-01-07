# Unipile Message Endpoint Fix V2

## Issue

All Unipile message endpoints are returning 404:
```
❌ All message endpoints failed: {
  triedEndpoints: [
    'chats endpoint',
    'linkedin/message endpoint',
    'accounts messages endpoint'
  ],
  lastError: {
    endpoint: 'accounts messages endpoint',
    status: 404,
    error: {
      message: 'Cannot POST /api/v1/accounts/w6RCf9xIQFapgm2DOLBwNA/messages',
      error: 'Not Found',
      statusCode: 404
    }
  }
}
```

## Root Cause Analysis

The issue is likely that:
1. **chatId format is incorrect** - The `chatId` might not be a valid `conversation_id` or `thread_id`
2. **Unipile API endpoints may have changed** - The endpoints we're trying might not exist
3. **Missing conversation context** - We need to look up the actual conversation_id from webhook events

## Solution Implemented

### 1. Webhook Lookup
- Now tries to find `conversation_id` and `thread_id` from webhook events
- Uses the chatId to match against stored webhook data

### 2. Unipile SDK Support
- Tries Unipile SDK methods first (if available)
- Falls back to direct API calls if SDK doesn't work

### 3. Multiple Endpoint Attempts
Now tries these endpoints in order:
1. `/api/v1/linkedin/message` with `conversation_id` (from webhook)
2. `/api/v1/linkedin/message` with `thread_id` (from webhook)
3. `/api/v1/linkedin/message` with `chatId` (original)
4. `/api/v1/chats/{chatId}/messages`
5. `/api/v1/conversations/{conversationId}/messages`

### 4. Better Error Handling
- Uses `axios` instead of `fetch` (more reliable)
- Better error messages showing which IDs were tried
- Logs conversation_id and thread_id for debugging

## Changes Made

**File**: `src/modules/messages/message.service.ts`

- ✅ Added webhook lookup to find conversation_id
- ✅ Added Unipile SDK support
- ✅ Switched from `fetch` to `axios` (like LinkedIn service)
- ✅ Added more endpoint variations
- ✅ Better error messages with ID formats

## How to Debug

### Check chatId Format

The `chatId` you're sending might not be the correct format. Check:

1. **What is the chatId?**
   - Is it from webhook events? (should have `chat_id` or `conversation_id`)
   - Is it from your database? (might need conversion)

2. **Check Webhook Events:**
   ```sql
   SELECT payload->>'chat_id' as chat_id, 
          payload->>'conversation_id' as conversation_id,
          payload->>'thread_id' as thread_id
   FROM "WebhookEvent"
   WHERE source = 'UNIPILE'
   ORDER BY "createdAt" DESC
   LIMIT 10;
   ```

3. **Verify the Format:**
   - `conversation_id` is usually a UUID or numeric ID
   - `chat_id` might be different from `conversation_id`
   - `thread_id` is the LinkedIn thread identifier

### Test with Correct ID

Try using the `conversation_id` from webhook events instead of `chatId`:

```bash
POST /api/v1/messages/send
{
  "chatId": "actual-conversation-id-from-webhook",
  "message": "Hello!"
}
```

## Expected Behavior

### Success Case:
```
📋 Found conversation details from webhook: { chatId, conversationId, threadId }
🔄 Trying linkedin/message endpoint (conversation_id): ...
✅ Message sent successfully via linkedin/message endpoint (conversation_id)
```

### If Webhook Lookup Fails:
```
⚠️ Could not fetch webhook data: ...
🔄 Trying linkedin/message endpoint (chatId): ...
✅ Message sent successfully via linkedin/message endpoint (chatId)
```

### All Fail Case:
```
❌ All message endpoints failed: {
  chatId: "...",
  conversationId: "...",
  threadId: "...",
  ...
}
Error: All Unipile message endpoints failed. Please verify that chatId is a valid conversation_id or thread_id.
```

## Next Steps

1. **Check your chatId source:**
   - Where are you getting the `chatId` from?
   - Is it from the frontend? Database? Webhook?

2. **Verify Webhook Data:**
   - Check if webhook events are being stored
   - Verify the `conversation_id` format in webhooks

3. **Test with Known Good ID:**
   - Get a `conversation_id` from a recent webhook event
   - Try sending a message with that ID

4. **Check Unipile Documentation:**
   - Verify the correct endpoint format
   - Check if authentication method has changed
   - Confirm the required parameters

## Alternative: Use LinkedIn Service Method

If the message service still doesn't work, you can use the LinkedIn service method directly:

```typescript
// This uses /api/v1/linkedin/message with conversation_id
await linkedinService.sendMessage({
  tenantId: 'your-tenant-id',
  conversationId: 'your-conversation-id', // Must be valid conversation_id
  text: 'Your message',
});
```

## Troubleshooting

### Issue: "chatId is not a valid conversation_id"

**Solution**: 
- Get the `conversation_id` from webhook events
- Use that instead of `chatId`
- The service now tries to do this automatically

### Issue: "All endpoints return 404"

**Possible causes**:
1. Unipile API endpoints have changed
2. Your Unipile plan doesn't include messaging
3. The account doesn't have permission to send messages
4. The conversation_id format is wrong

**Solution**:
- Check Unipile dashboard for API documentation
- Verify your account has messaging enabled
- Contact Unipile support for correct endpoint format

---

**Last Updated**: 2026-01-06  
**Status**: ✅ Updated - Added webhook lookup and multiple endpoint attempts
