import { prisma } from '../src/db/prisma/client.js';

async function migrateProspectData() {
  console.log('🔄 Migrating existing prospects to automation lifecycle...');
  
  const prospects = await prisma.prospect.findMany({
    where: {
      OR: [
        { sentFirstMessage: true },
        { sentSecondMessage: true },
        { sentThirdMessage: true },
      ],
    },
  });
  
  console.log(`Found ${prospects.length} prospects to migrate`);
  
  for (const prospect of prospects) {
    let followUpStage = 'NO_MESSAGE_SENT';
    let messageSequence = 0;
    
    if (prospect.sentThirdMessage) {
      followUpStage = 'MESSAGE_3_SENT';
      messageSequence = 3;
    } else if (prospect.sentSecondMessage) {
      followUpStage = 'MESSAGE_2_SENT';
      messageSequence = 2;
    } else if (prospect.sentFirstMessage) {
      followUpStage = 'MESSAGE_1_SENT';
      messageSequence = 1;
    }
    
    const lastMessageSentAt = prospect.thirdMessageSentAt || 
                              prospect.secondMessageSentAt || 
                              prospect.firstMessageSentAt;
    
    // Map existing status to new leadStatus
    let leadStatus = 'UNQUALIFIED';
    if (prospect.status === 'HOT_LEAD') {
      leadStatus = 'HOT_LEAD';
    } else if (prospect.status === 'QUALIFICATION') {
      leadStatus = 'QUALIFIED';
    } else if (prospect.status === 'LTFU') {
      leadStatus = 'LTFU';
    } else if (prospect.status === 'REVIEW') {
      leadStatus = 'REVIEW';
    } else if (prospect.status === 'DQ') {
      leadStatus = 'DISQUALIFIED';
    }
    
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        followUpStage: followUpStage as any,
        messageSequence,
        lastMessageSentAt,
        nextFollowUpAt: prospect.nextFollowUpDate,
        leadStatus: leadStatus as any,
      },
    });
  }
  
  console.log('✅ Migration complete');
}

migrateProspectData()
  .catch(console.error)
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
