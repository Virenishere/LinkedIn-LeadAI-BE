#!/usr/bin/env node

/**
 * Unipile Webhook Testing Script
 * Run with: node scripts/test-webhook.js [baseUrl]
 */

const BASE_URL = process.argv[2] || 'http://localhost:8000';
const ENDPOINT = `${BASE_URL}/api/v1/webhooks/unipile`;
const DEBUG_ENDPOINT = `${BASE_URL}/api/v1/webhooks/debug`;

// Test webhook payloads
const testEvents = {
  MESSAGE_RECEIVED: {
    type: 'MESSAGE_RECEIVED',
    account_id: 'test_account_123',
    provider: 'linkedin',
    object: {
      message_id: `msg_${Date.now()}`,
      thread_id: 'thread_456',
      sender: {
        linkedin_id: 'test_user',
        profile_url: 'https://linkedin.com/in/test',
      },
      content: 'Hello, I am interested in your product!',
      timestamp: new Date().toISOString(),
    },
  },
  CONNECTION_ACCEPTED: {
    type: 'CONNECTION_ACCEPTED',
    account_id: 'test_account_123',
    provider: 'linkedin',
    object: {
      linkedin_id: 'test_user',
      profile_url: 'https://linkedin.com/in/test',
      public_identifier: 'test-user',
    },
  },
  ACCOUNT_STATUS_CHANGED: {
    type: 'ACCOUNT_STATUS_CHANGED',
    account_id: 'test_account_123',
    provider: 'linkedin',
    object: {
      status: 'OK',
    },
  },
  MESSAGE_SENT: {
    type: 'MESSAGE_SENT',
    account_id: 'test_account_123',
    provider: 'linkedin',
    object: {
      message_id: `msg_${Date.now()}`,
      id: `msg_${Date.now()}`,
      status: 'sent',
    },
  },
};

async function sendWebhook(eventType, payload) {
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json();
    return { success: response.ok, data, status: response.status };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function viewWebhooks(limit = 5) {
  try {
    const response = await fetch(`${DEBUG_ENDPOINT}?limit=${limit}&source=UNIPILE`);
    const data = await response.json();
    return data;
  } catch (error) {
    return { error: error.message };
  }
}

async function runTests() {
  console.log('🧪 Testing Unipile Webhook Endpoint');
  console.log(`📍 Endpoint: ${ENDPOINT}\n`);

  // Test each event type
  for (const [eventType, payload] of Object.entries(testEvents)) {
    console.log(`📨 Testing: ${eventType}`);
    const result = await sendWebhook(eventType, payload);
    
    if (result.success) {
      console.log(`✅ Success:`, JSON.stringify(result.data, null, 2));
    } else {
      console.log(`❌ Failed:`, result.error || result.data);
    }
    console.log('');
    
    // Small delay between requests
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  // View stored webhooks
  console.log('📋 Viewing stored webhooks (last 5)...');
  const webhooks = await viewWebhooks(5);
  console.log(JSON.stringify(webhooks, null, 2));

  console.log('\n✅ Testing complete!');
  console.log('\n💡 Tips:');
  console.log(`   - Check server logs for full JSON payloads`);
  console.log(`   - Use: GET ${DEBUG_ENDPOINT} to view all webhooks`);
  console.log(`   - See WEBHOOK_TESTING_GUIDE.md for more details`);
}

// Check if fetch is available (Node 18+)
if (typeof fetch === 'undefined') {
  console.error('❌ Error: This script requires Node.js 18+ (for fetch API)');
  console.log('   Alternative: Use scripts/test-webhook.sh instead');
  process.exit(1);
}

runTests().catch(console.error);
