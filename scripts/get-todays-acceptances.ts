/**
 * Script to find LinkedIn connections from today and compare with database
 */
import { PrismaClient } from '../src/generated/prisma/index.js';

const prisma = new PrismaClient();

// Names from LinkedIn screenshots - people who connected on January 13, 2026
const linkedInConnections = [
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

async function compareConnections() {
  console.log(`\n📋 Checking ${linkedInConnections.length} people from LinkedIn screenshots...\n`);
  console.log('='.repeat(90));

  const found: any[] = [];
  const notFound: string[] = [];
  const foundButNotAccepted: any[] = [];

  for (const name of linkedInConnections) {
    // Search by name (case insensitive, partial match)
    const prospects = await prisma.prospect.findMany({
      where: {
        OR: [
          { fullName: { contains: name, mode: 'insensitive' } },
          { fullName: { contains: name.split(' ')[0], mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        fullName: true,
        firstName: true,
        lastName: true,
        company: true,
        position: true,
        linkedInUrl: true,
        status: true,
        connectionAcceptedAt: true,
        connectionSentAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (prospects.length === 0) {
      notFound.push(name);
    } else {
      // Check if any match has connectionAcceptedAt set for today
      const today = new Date();
      const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
      
      const matchedProspect = prospects.find(p => 
        p.fullName?.toLowerCase().includes(name.toLowerCase()) ||
        name.toLowerCase().includes(p.fullName?.toLowerCase() || '')
      ) || prospects[0];

      if (matchedProspect.connectionAcceptedAt && matchedProspect.connectionAcceptedAt >= startOfToday) {
        found.push({ searchName: name, ...matchedProspect });
      } else {
        foundButNotAccepted.push({ searchName: name, ...matchedProspect });
      }
    }
  }

  // Report: Found and marked as accepted today
  console.log(`\n✅ FOUND & MARKED AS ACCEPTED TODAY (${found.length}):`);
  console.log('-'.repeat(90));
  found.forEach((p, i) => {
    console.log(`${i + 1}. ${p.searchName}`);
    console.log(`   DB Name: ${p.fullName} | Status: ${p.status}`);
    console.log(`   Accepted: ${p.connectionAcceptedAt?.toLocaleString()}`);
  });

  // Report: Found in DB but NOT marked as accepted today
  console.log(`\n⚠️  FOUND IN DB BUT NOT MARKED AS ACCEPTED TODAY (${foundButNotAccepted.length}):`);
  console.log('-'.repeat(90));
  foundButNotAccepted.forEach((p, i) => {
    console.log(`${i + 1}. ${p.searchName}`);
    console.log(`   DB Name: ${p.fullName} | Status: ${p.status}`);
    console.log(`   connectionAcceptedAt: ${p.connectionAcceptedAt?.toLocaleString() || 'NULL'}`);
    console.log(`   connectionSentAt: ${p.connectionSentAt?.toLocaleString() || 'NULL'}`);
    console.log(`   URL: ${p.linkedInUrl}`);
  });

  // Report: NOT found in database at all
  console.log(`\n❌ NOT FOUND IN DATABASE (${notFound.length}):`);
  console.log('-'.repeat(90));
  notFound.forEach((name, i) => {
    console.log(`${i + 1}. ${name}`);
  });

  // Summary
  console.log('\n' + '='.repeat(90));
  console.log('📊 SUMMARY:');
  console.log(`   LinkedIn shows: ${linkedInConnections.length} connections today`);
  console.log(`   ✅ Correctly tracked in DB: ${found.length}`);
  console.log(`   ⚠️  In DB but not marked as accepted: ${foundButNotAccepted.length}`);
  console.log(`   ❌ Missing from DB entirely: ${notFound.length}`);
  console.log('='.repeat(90));

  await prisma.$disconnect();
}

compareConnections();
