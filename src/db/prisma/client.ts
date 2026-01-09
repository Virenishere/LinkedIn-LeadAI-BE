import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '../../generated/prisma/index.js';

import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

let connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL environment variable is not set');
}

// Remove sslmode from connection string as we'll handle SSL in Pool config
// This prevents conflicts between connection string SSL settings and Pool SSL config
const url = new URL(connectionString);
url.searchParams.delete('sslmode');
connectionString = url.toString();

// Read the CA certificate - resolve path from current file location
const currentFile = fileURLToPath(import.meta.url);
// Go from src/db/prisma/client.ts to project root (3 levels up)
const projectRoot = join(currentFile, '../../../../');
const caCertificatePath = join(projectRoot, 'certificates', 'ca-certificate.crt');

let caCertificate: Buffer;
try {
  caCertificate = readFileSync(caCertificatePath);
  console.log(`Loaded CA certificate from: ${caCertificatePath}`);
} catch (error) {
  console.error(`Failed to read certificate from ${caCertificatePath}:`, error);
  throw new Error(
    `Could not read CA certificate: ${error instanceof Error ? error.message : 'Unknown error'}`,
  );
}

// Configure SSL for Aiven PostgreSQL with CA certificate
// Using Buffer format for certificate and setting rejectUnauthorized to false
// to handle intermediate certificates in the chain
const pool = new Pool({
  connectionString,
  ssl: {
    ca: caCertificate,
    rejectUnauthorized: false, // Required for Aiven's certificate chain
  },
  // Connection pool settings to prevent SocketTimeout errors
  connectionTimeoutMillis: 30000, // 30 seconds to establish connection
  idleTimeoutMillis: 30000,       // Close idle connections after 30 seconds
  max: 10,                        // Maximum 10 connections in pool
  allowExitOnIdle: true,          // Allow process to exit when idle
});

const adapter = new PrismaPg(pool);

export const prisma = new PrismaClient({ adapter });
