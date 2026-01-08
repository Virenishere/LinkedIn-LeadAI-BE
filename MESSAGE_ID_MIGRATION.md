# Message API Migration: chatId → messageId

## Overview

The `/api/v1/messages/send` endpoint **now requires `messageId`** as the parameter. The `chatId` parameter has been **completely removed** and is no longer accepted.

## API Change

### ❌ Old Format (No Longer Works)
```json
POST /api/v1/messages/send
{
  "chatId": "ACoAAEvIjLoBIrB6CJ8SuX5YF6174ZQ3mwdQp6A",  // ❌ Will return 400 error
  "message": "hi"
}
```

### ✅ New Format (Required)
```json
POST /api/v1/messages/send
{
  "messageId": "ACoAAEvIjLoBIrB6CJ8SuX5YF6174ZQ3mwdQp6A",  // ✅ Required
  "message": "hi"
}
```

## Why the Change?

1. **Clarity**: The parameter name `messageId` better reflects that it can be either:
   - A LinkedIn message ID
   - A conversation/chat ID
   - The system automatically resolves it to the correct `conversation_id`

2. **Consistency**: Aligns with other parts of the API that use `messageId`

3. **Future-proofing**: Prepares for future features that specifically work with message IDs

## Frontend Migration Steps

### Step 1: Update Request Payload

**Before:**
```javascript
const response = await fetch('/api/v1/messages/send', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`
  },
  body: JSON.stringify({
    chatId: connectionId,  // ❌ Old parameter
    message: messageText
  })
});
```

**After:**
```javascript
const response = await fetch('/api/v1/messages/send', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`
  },
  body: JSON.stringify({
    messageId: connectionId,  // ✅ New parameter
    message: messageText
  })
});
```

### Step 2: Update TypeScript Types (if applicable)

**Before:**
```typescript
interface SendMessageRequest {
  chatId: string;
  message: string;
}
```

**After:**
```typescript
interface SendMessageRequest {
  messageId: string;  // Primary parameter
  message: string;
}
```

### Step 3: Update Component Props/State

If you have React components or other UI components that use `chatId`:

**Before:**
```typescript
const sendMessage = (chatId: string, message: string) => {
  // ...
};
```

**After:**
```typescript
const sendMessage = (messageId: string, message: string) => {
  // ...
};
```

## Breaking Change

❌ **The `chatId` parameter is no longer supported**. Requests using `chatId` will return a 400 error:
```json
{
  "success": false,
  "error": "messageId is required"
}
```

⚠️ **This is a breaking change** - all frontend code must be updated to use `messageId`.

## Testing

After updating your frontend:

1. **Test from Connection Tab:**
   - Send a message using the new `messageId` parameter
   - Verify the message is sent successfully
   - Check browser console for any errors

2. **Test from Message Tab:**
   - Ensure messages still send correctly
   - Verify the response format hasn't changed

## Response Format

The response format remains unchanged:

```json
{
  "success": true,
  "data": {
    "object": "MessageSent",
    "message_id": "lvCBdUAvWCCV3yTXmQ9Y8g"
  },
  "message": "Message sent successfully"
}
```

## Error Handling

Error responses remain the same:

```json
{
  "success": false,
  "error": "Error message here"
}
```

## Questions?

If you encounter any issues during migration:
1. Check server logs for detailed error messages
2. Verify the `messageId` value is correct
3. Ensure authentication token is valid
4. Check that the LinkedIn account is connected and active

---

**Last Updated:** 2026-01-06
**Status:** ✅ Backward compatible - migration recommended
