import 'dotenv/config';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '../../generated/prisma/index.js';

import { Pool, PoolClient } from 'pg';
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

let caCertificate: Buffer | undefined;
if (existsSync(caCertificatePath)) {
  try {
    caCertificate = readFileSync(caCertificatePath);
    console.log(`Loaded CA certificate from: ${caCertificatePath}`);
  } catch (error) {
    console.warn(`Failed to read certificate from ${caCertificatePath}:`, error);
  }
}

// Configure SSL for Aiven PostgreSQL with CA certificate
// Using Buffer format for certificate and setting rejectUnauthorized to false
// to handle intermediate certificates in the chain
const pool = new Pool({
  connectionString,
  ssl: caCertificate
    ? {
        ca: caCertificate,
        rejectUnauthorized: false, // Required for Aiven's certificate chain
      }
    : {
        rejectUnauthorized: false, // Fallback: accept any certificate
      },
  // Connection pool settings to prevent timeout errors with cloud databases
  connectionTimeoutMillis: 60000, // 60 seconds to establish connection (increased)
  idleTimeoutMillis: 30000,       // Close idle connections after 30 seconds
  max: 10,                        // Maximum 10 connections in pool
  min: 0,                         // Don't keep minimum connections (let pool manage)
  allowExitOnIdle: true,          // Allow process to exit when idle
  // TCP keepalive settings - critical for cloud-hosted databases
  keepAlive: true,                // Enable TCP keepalive
  keepAliveInitialDelayMillis: 5000, // Start keepalive after 5 seconds of idle
});

// Handle pool errors to prevent crashes - attempt reconnection
pool.on('error', (err) => {
  console.error('PostgreSQL pool error:', err.message);
  // Don't crash on connection errors - the pool will create new connections as needed
});

// Log connection events for debugging
pool.on('connect', (client: PoolClient) => {
  console.log('PostgreSQL connection established');
  // Set statement timeout on each new connection to prevent long-running queries
  client.query('SET statement_timeout = 30000').catch(() => {
    // Ignore errors setting timeout
  });
});

pool.on('remove', () => {
  console.log('PostgreSQL connection removed from pool');
});

const adapter = new PrismaPg(pool);

export const prisma = new PrismaClient({ adapter });

// Helper function to test database connectivity with retry
export async function testDatabaseConnection(retries = 3, delay = 2000): Promise<boolean> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const client = await pool.connect();
      await client.query('SELECT 1');
      client.release();
      console.log(`✅ Database connection successful (attempt ${attempt})`);
      return true;
    } catch (error) {
      console.error(`❌ Database connection attempt ${attempt}/${retries} failed:`, 
        error instanceof Error ? error.message : error);
      if (attempt < retries) {
        console.log(`Retrying in ${delay / 1000} seconds...`);
        await new Promise(resolve => setTimeout(resolve, delay));
        delay *= 1.5; // Exponential backoff
      }
    }
  }
  console.error('❌ All database connection attempts failed');
  return false;
}

// Helper to gracefully shutdown the pool
export async function closeDatabaseConnection(): Promise<void> {
  try {
    await pool.end();
    console.log('PostgreSQL pool closed');
  } catch (error) {
    console.error('Error closing PostgreSQL pool:', error);
  }
}
