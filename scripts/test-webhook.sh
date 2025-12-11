#!/bin/bash

# Unipile Webhook Testing Script
# This script helps you test your webhook endpoint

BASE_URL="${1:-http://localhost:8000}"
ENDPOINT="${BASE_URL}/api/v1/webhooks/unipile"

echo "🧪 Testing Unipile Webhook Endpoint"
echo "📍 Endpoint: ${ENDPOINT}"
echo ""

# Test 1: MESSAGE_RECEIVED
echo "📨 Test 1: MESSAGE_RECEIVED event"
RESPONSE=$(curl -s -X POST "${ENDPOINT}" \
  -H "Content-Type: application/json" \
  -d "{
    \"type\": \"MESSAGE_RECEIVED\",
    \"account_id\": \"test_account_123\",
    \"provider\": \"linkedin\",
    \"object\": {
      \"message_id\": \"msg_$(date +%s)\",
      \"thread_id\": \"thread_456\",
      \"sender\": {
        \"linkedin_id\": \"test_user\",
        \"profile_url\": \"https://linkedin.com/in/test\"
      },
      \"content\": \"Hello, I am interested in your product!\",
      \"timestamp\": \"$(date -u +"%Y-%m-%dT%H:%M:%SZ")\"
    }
  }")

echo "Response: ${RESPONSE}"
echo ""

# Test 2: CONNECTION_ACCEPTED
echo "🤝 Test 2: CONNECTION_ACCEPTED event"
RESPONSE=$(curl -s -X POST "${ENDPOINT}" \
  -H "Content-Type: application/json" \
  -d "{
    \"type\": \"CONNECTION_ACCEPTED\",
    \"account_id\": \"test_account_123\",
    \"provider\": \"linkedin\",
    \"object\": {
      \"linkedin_id\": \"test_user\",
      \"profile_url\": \"https://linkedin.com/in/test\",
      \"public_identifier\": \"test-user\"
    }
  }")

echo "Response: ${RESPONSE}"
echo ""

# Test 3: ACCOUNT_STATUS_CHANGED
echo "📊 Test 3: ACCOUNT_STATUS_CHANGED event"
RESPONSE=$(curl -s -X POST "${ENDPOINT}" \
  -H "Content-Type: application/json" \
  -d "{
    \"type\": \"ACCOUNT_STATUS_CHANGED\",
    \"account_id\": \"test_account_123\",
    \"provider\": \"linkedin\",
    \"object\": {
      \"status\": \"OK\"
    }
  }")

echo "Response: ${RESPONSE}"
echo ""

# View stored webhooks
echo "📋 Viewing stored webhooks (last 5)..."
curl -s "${BASE_URL}/api/v1/webhooks/debug?limit=5&source=UNIPILE" | jq '.' 2>/dev/null || curl -s "${BASE_URL}/api/v1/webhooks/debug?limit=5&source=UNIPILE"

echo ""
echo "✅ Testing complete!"
echo ""
echo "💡 Tips:"
echo "   - Check server logs for full JSON payloads"
echo "   - Use: GET ${BASE_URL}/api/v1/webhooks/debug to view all webhooks"
echo "   - See WEBHOOK_TESTING_GUIDE.md for more details"
