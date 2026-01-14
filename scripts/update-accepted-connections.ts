/**
 * Manually update the 23 people from LinkedIn who accepted today
 * This is a one-time fix until the sync mechanism is corrected
 */
import { PrismaClient } from '../src/generated/prisma/index.js';

const prisma = new PrismaClient();

// Names from LinkedIn screenshots - people who connected on January 13, 2026
const acceptedToday = [
  'Donald McGuire',
  'Rajeev Soni',
  'Rishikesh Gupta',
  'Naresh Nagarwal',
  'Ward Olgreen',
  'Tracy R Reed',
  'Herry Angky Wambrauw',
  'Nipun Soni',
  'Aditya Varma',
  'Kevin Saldanha',
  'Dr Kousar Shah',
  'Rupen Chanda',
  'Vinay Hipparge',
  'Praveen Nair',
  'KB Gaur',
  'Rudresh Kalyani',
  'Ammar Idrees',
  'Amit Kumar Malik',
  'Richard Judge',
  'Ian Scarffe',
  'Akshay Saini',
  'Aishvary Pratap',
  'Varinderpreet Singh',
];

async function updateAcceptedConnections() {
  console.log(`\n🔄 Updating ${acceptedToday.length} accepted connections...\n`);
  
  let updated = 0;
  let notFound = 0;
  let alreadyUpdated = 0;

  for (const name of acceptedToday) {
    // Find prospect by name
    const prospect = await prisma.prospect.findFirst({
      where: {
        OR: [
          { fullName: { contains: name, mode: 'insensitive' } },
          { fullName: { contains: name.split(' ')[0], mode: 'insensitive' } },
        ],
        status: 'CONNECTION_PENDING', // Only update if still pending
      },
    });

    if (!prospect) {
      // Check if already updated
      const existingProspect = await prisma.prospect.findFirst({
        where: {
          OR: [
            { fullName: { contains: name, mode: 'insensitive' } },
            { fullName: { contains: name.split(' ')[0], mode: 'insensitive' } },
          ],
          status: { in: ['CONNECTED', 'ACCEPTED_REQUEST', 'REPLIED'] },
        },
      });
      
      if (existingProspect) {
        console.log(`⏭️  ${name} - Already has status: ${existingProspect.status}`);
        alreadyUpdated++;
      } else {
        console.log(`❌ ${name} - Not found in database`);
        notFound++;
      }
      continue;
    }

    // Update to ACCEPTED_REQUEST
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'ACCEPTED_REQUEST',
        connectionAcceptedAt: new Date(),
      },
    });

    console.log(`✅ ${name} - Updated to ACCEPTED_REQUEST`);
    updated++;
  }

  console.log('\n' + '='.repeat(60));
  console.log('📊 SUMMARY:');
  console.log(`   ✅ Updated: ${updated}`);
  console.log(`   ⏭️  Already updated: ${alreadyUpdated}`);
  console.log(`   ❌ Not found: ${notFound}`);
  console.log('='.repeat(60) + '\n');

  await prisma.$disconnect();
}

updateAcceptedConnections();

