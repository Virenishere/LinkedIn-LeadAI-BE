import { Request, Response } from 'express';
import { prisma } from '../../db/prisma/client.js';

// FIXED: Import from your actual server file
let io: any;

async function getIO() {
  if (!io) {
    try {
      // Try index.js first
      const serverModule = await import('../../index.js');
      io = serverModule.io;
      console.log('✅ Loaded io from index.js');
    } catch (e1) {
      try {
        // Try server.js
        const serverModule = await import('../../server.js');
        io = serverModule.io;
        console.log('✅ Loaded io from server.js');
      } catch (e2) {
        console.error('❌ Could not load io from index.js or server.js');
        throw new Error('Socket.IO not available');
      }
    }
  }
  return io;
}

interface UnipileWebhookPayload {
  event: string; // "message_received"
  folder?: string[];
  sender: {
    attendee_id: string;
    attendee_name: string;
    attendee_specifics: {
      provider: string;
      is_company: boolean;
      member_urn: string;
      occupation: string;
      network_distance: string;
    };
    attendee_profile_url: string;
    attendee_provider_id: string;
  };
  chat_id: string;
  message: string;
  subject?: string;
  is_event?: number;
  is_group?: boolean;
  attendees: Array<{
    attendee_id: string;
    attendee_name: string;
    attendee_specifics: {
      provider: string;
      is_company: boolean;
      member_urn: string;
      occupation: string;
      network_distance: string;
    };
    attendee_profile_url: string;
    attendee_provider_id: string;
  }>;
  timestamp: string;
  account_id: string;
  message_id: string;
  attachments?: any[];
  account_info?: {
    type: string;
    feature: string;
    user_id: string;
  };
  account_type?: string;
  message_type: string; // "MESSAGE"
  webhook_name?: string;
  provider_chat_id?: string;
  chat_content_type?: string | null;
  provider_message_id: string;
}

export async function handleUnipileWebhook(req: Request, res: Response) {
  console.log('\n' + '='.repeat(70));
  console.log('🔔 UNIPILE WEBHOOK RECEIVED');
  console.log('='.repeat(70));

  try {
    const payload: UnipileWebhookPayload = req.body;

    console.log('📋 Event:', payload.event);
    console.log('📧 Message ID:', payload.message_id);
    console.log('👤 Sender:', payload.sender?.attendee_name);
    console.log('🆔 Account ID:', payload.account_id);
    console.log('💬 Message:', payload.message);
    console.log('📁 Folder:', payload.folder);
    console.log('🎯 Message Type:', payload.message_type);

    // Store webhook event
    const webhookEvent = await prisma.webhookEvent.create({
      data: {
        source: 'UNIPILE',
        type: payload.event || 'message_received',
        payload: payload as any,
        processed: false,
      },
    });

    console.log('✅ Stored in database, ID:', webhookEvent.id);

    // Process based on event type
    switch (payload.event) {
      case 'message_received':
      case 'messaging.message':
      case 'MESSAGE_RECEIVED':
        console.log('📨 Processing as incoming message...');
        await handleMessageReceived(payload, webhookEvent.id);
        break;

      case 'connection_accepted':
      case 'CONNECTION_ACCEPTED':
        console.log('🤝 Processing as connection accepted...');
        await handleConnectionAccepted(payload, webhookEvent.id);
        break;

      default:
        console.log('⚠️  Unhandled event type:', payload.event);
        console.log('   Will still broadcast to clients...');
    }

    // Mark as processed
    await prisma.webhookEvent.update({
      where: { id: webhookEvent.id },
      data: { processed: true, processedAt: new Date() },
    });

    console.log('✅ Marked as processed');

    // ✅ BROADCAST TO WEBSOCKET CLIENTS - ALWAYS DO THIS
    console.log('\n📡 ========== WEBSOCKET BROADCAST ==========');
    await broadcastWebhookEvent(payload);
    console.log('📡 ========== BROADCAST COMPLETE ==========\n');

    console.log('='.repeat(70) + '\n');
    res.status(200).json({ success: true, received: true });
  } catch (error: any) {
    console.error('❌ [Webhook] ERROR:', error);
    console.error('Stack:', error.stack);
    res.status(500).json({ success: false, error: error.message });
  }
}

async function handleMessageReceived(payload: UnipileWebhookPayload, webhookEventId: string) {
  try {
    // Find LinkedIn account by Unipile account_id
    const linkedInAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: payload.account_id },
      include: { tenant: true },
    });

    if (!linkedInAccount) {
      console.error('❌ LinkedIn account not found:', payload.account_id);
      console.error('   Skipping database operations but will still broadcast');
      return;
    }

    console.log('✅ Found LinkedIn account');
    console.log('   Tenant ID:', linkedInAccount.tenantId);
    console.log('   Profile:', linkedInAccount.profileName);

    // Get the OTHER person in conversation (not the sender who is usually "SELF")
    const otherAttendee =
      payload.attendees?.find((a) => a.attendee_specifics?.network_distance !== 'SELF') ||
      payload.attendees?.[0];

    if (!otherAttendee) {
      console.error('❌ No attendee found in payload');
      return;
    }

    console.log('👥 Other attendee:', otherAttendee.attendee_name);

    const linkedInUrl =
      otherAttendee.attendee_profile_url ||
      `https://linkedin.com/in/${otherAttendee.attendee_provider_id}`;

    let prospect = await prisma.prospect.findFirst({
      where: {
        OR: [{ linkedInId: otherAttendee.attendee_provider_id }, { linkedInUrl }],
        tenantId: linkedInAccount.tenantId,
      },
    });

    if (!prospect) {
      console.log('📝 Creating new prospect...');
      const [firstName, ...lastNameParts] = otherAttendee.attendee_name.split(' ');
      prospect = await prisma.prospect.create({
        data: {
          linkedInUrl,
          linkedInId: otherAttendee.attendee_provider_id,
          firstName: firstName || 'Unknown',
          lastName: lastNameParts.join(' ') || '',
          fullName: otherAttendee.attendee_name,
          headline: otherAttendee.attendee_specifics?.occupation,
          status: 'CONNECTED',
          tenantId: linkedInAccount.tenantId,
          linkedInAccountId: linkedInAccount.id,
          source: 'WEBHOOK',
        },
      });
      console.log('✅ Created prospect:', prospect.id);
    } else {
      console.log('✅ Found existing prospect:', prospect.id);
    }

    // Find or create conversation
    let conversation = await prisma.conversation.findUnique({
      where: { unipileThreadId: payload.chat_id },
    });

    if (!conversation) {
      console.log('💬 Creating new conversation...');
      conversation = await prisma.conversation.create({
        data: {
          prospectId: prospect.id,
          unipileThreadId: payload.chat_id,
          status: 'ACTIVE',
          lastMessageAt: new Date(payload.timestamp),
        },
      });
      console.log('✅ Created conversation:', conversation.id);
    } else {
      console.log('✅ Found existing conversation:', conversation.id);
    }

    // Store message
    await prisma.message.create({
      data: {
        prospectId: prospect.id,
        linkedInAccountId: linkedInAccount.id,
        conversationId: conversation.id,
        body: payload.message,
        sequence: 0,
        status: 'DELIVERED',
        scheduledFor: new Date(payload.timestamp),
        sentAt: new Date(payload.timestamp),
        deliveredAt: new Date(payload.timestamp),
        unipileMessageId: payload.provider_message_id,
      },
    });

    console.log('✅ Stored message in database');

    // Update conversation
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: new Date(payload.timestamp),
        prospectRepliedAt: new Date(payload.timestamp),
        status: 'REPLIED',
      },
    });

    // Update prospect
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        lastMessageAt: new Date(payload.timestamp),
        repliedAt: new Date(payload.timestamp),
        status: 'REPLIED',
      },
    });

    console.log('✅ Database updated successfully');
  } catch (error) {
    console.error('❌ Error processing message:', error);
    // Don't throw - we still want to broadcast
  }
}

async function handleConnectionAccepted(payload: UnipileWebhookPayload, webhookEventId: string) {
  try {
    const linkedInAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: payload.account_id },
    });

    if (!linkedInAccount) {
      console.error('❌ LinkedIn account not found:', payload.account_id);
      return;
    }

    const attendee = payload.attendees?.[0];
    if (!attendee) return;

    const prospect = await prisma.prospect.findFirst({
      where: {
        linkedInId: attendee.attendee_provider_id,
        tenantId: linkedInAccount.tenantId,
      },
    });

    if (prospect) {
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          status: 'CONNECTED',
          connectionAcceptedAt: new Date(payload.timestamp),
        },
      });

      console.log('✅ Connection accepted for prospect:', prospect.fullName);
    }
  } catch (error) {
    console.error('❌ Error processing connection:', error);
  }
}

async function broadcastWebhookEvent(payload: UnipileWebhookPayload) {
  console.log('🚀 Broadcasting...');

  try {
    // Get IO instance
    const socketIO = await getIO();

    if (!socketIO) {
      console.error('❌ Socket.IO instance not available!');
      return;
    }

    console.log('✅ Socket.IO instance loaded');

    // Find tenant
    const linkedInAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: payload.account_id },
      select: { tenantId: true },
    });

    if (!linkedInAccount) {
      console.error('❌ LinkedIn account not found for account_id:', payload.account_id);
      console.error('   Cannot determine tenant to broadcast to');
      return;
    }

    const tenantId = linkedInAccount.tenantId;
    console.log('🎯 Target tenant:', tenantId);
    console.log('   Room: tenant:' + tenantId);

    // Check sockets in room
    const socketsInRoom = await socketIO.in(`tenant:${tenantId}`).fetchSockets();
    console.log(`📊 Clients in room: ${socketsInRoom.length}`);

    if (socketsInRoom.length === 0) {
      console.warn('⚠️  No clients connected to tenant:' + tenantId);

      // Show all connected sockets for debugging
      const allSockets = await socketIO.fetchSockets();
      console.log(`   Total connected: ${allSockets.length}`);
      if (allSockets.length > 0) {
        console.log('   Connected sockets:');
        allSockets.forEach((s) => {
          console.log(`     - ${s.data.user?.email} (tenant: ${s.data.user?.tenantId})`);
          console.log(`       Rooms: ${Array.from(s.rooms).join(', ')}`);
        });
      }
      return;
    }

    socketsInRoom.forEach((s) => {
      console.log(`  ✅ Will send to: ${s.data.user?.email} (${s.id})`);
    });

    // Prepare data
    const broadcastData = {
      type: 'NEW_MESSAGE',
      data: payload,
      timestamp: new Date().toISOString(),
    };

    console.log('📦 Broadcasting:', {
      event: payload.event,
      sender: payload.sender?.attendee_name,
      message: payload.message?.substring(0, 50),
      to: `${socketsInRoom.length} client(s)`,
    });

    // EMIT
    socketIO.to(`tenant:${tenantId}`).emit('webhook:message', broadcastData);
    console.log(`✅ Broadcast complete! Sent to ${socketsInRoom.length} client(s)`);
  } catch (error) {
    console.error('❌ Broadcast error:', error);
    if (error instanceof Error) {
      console.error('   Message:', error.message);
      console.error('   Stack:', error.stack);
    }
  }
}
