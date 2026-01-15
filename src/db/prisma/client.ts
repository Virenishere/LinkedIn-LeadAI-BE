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

/**
 * Safely parse and reconstruct PostgreSQL connection URL
 * Handles passwords with special characters that need URL encoding
 */
function parseAndReconstructConnectionUrl(urlString: string): string {
  try {
    // Try to parse as-is first (in case it's already properly encoded)
    const url = new URL(urlString);
    url.searchParams.delete('sslmode');
    return url.toString();
  } catch (error) {
    // If parsing fails, the password likely contains unencoded special characters
    // Parse manually by splitting on known delimiters
    // Format: postgres://username:password@host:port/database?query
    
    // Extract protocol
    if (!urlString.startsWith('postgres://') && !urlString.startsWith('postgresql://')) {
      throw new Error(`Invalid PostgreSQL URL protocol. Expected postgres:// or postgresql://`);
    }
    
    // Remove protocol
    const withoutProtocol = urlString.replace(/^postgres(ql)?:\/\//, '');
    
    // Split on '@' to separate credentials from host/path
    const atIndex = withoutProtocol.indexOf('@');
    if (atIndex === -1) {
      throw new Error('Invalid PostgreSQL URL: missing @ separator');
    }
    
    const credentials = withoutProtocol.substring(0, atIndex);
    const hostPathQuery = withoutProtocol.substring(atIndex + 1);
    
    // Split credentials on ':' - but password may contain ':', so we need to be careful
    // Username is everything before the first ':', password is everything after until '@'
    const colonIndex = credentials.indexOf(':');
    if (colonIndex === -1) {
      throw new Error('Invalid PostgreSQL URL: missing password separator');
    }
    
    const username = credentials.substring(0, colonIndex);
    const password = credentials.substring(colonIndex + 1);
    
    // Parse host:port/database?query
    // Find the '/' that separates host:port from database
    const slashIndex = hostPathQuery.indexOf('/');
    if (slashIndex === -1) {
      throw new Error('Invalid PostgreSQL URL: missing database name');
    }
    
    const hostPort = hostPathQuery.substring(0, slashIndex);
    const dbAndQuery = hostPathQuery.substring(slashIndex + 1);
    
    // Split host and port
    const lastColonIndex = hostPort.lastIndexOf(':');
    let host: string;
    let port: string | undefined;
    
    if (lastColonIndex !== -1) {
      // Check if the part after ':' is a number (port)
      const potentialPort = hostPort.substring(lastColonIndex + 1);
      if (/^\d+$/.test(potentialPort)) {
        host = hostPort.substring(0, lastColonIndex);
        port = potentialPort;
      } else {
        // IPv6 address or hostname with ':' in it
        host = hostPort;
      }
    } else {
      host = hostPort;
    }
    
    // Split database and query
    const queryIndex = dbAndQuery.indexOf('?');
    const database = queryIndex !== -1 ? dbAndQuery.substring(0, queryIndex) : dbAndQuery;
    const queryString = queryIndex !== -1 ? dbAndQuery.substring(queryIndex) : '';
    
    // URL encode username and password to handle special characters
    const encodedUsername = encodeURIComponent(username);
    const encodedPassword = encodeURIComponent(password);
    
    // Remove sslmode from query string if present
    let cleanQuery = queryString;
    if (cleanQuery) {
      const queryParams = new URLSearchParams(cleanQuery.substring(1));
      queryParams.delete('sslmode');
      cleanQuery = queryParams.toString() ? `?${queryParams.toString()}` : '';
    }
    
    // Reconstruct the URL with properly encoded credentials
    const portPart = port ? `:${port}` : '';
    return `postgresql://${encodedUsername}:${encodedPassword}@${host}${portPart}/${database}${cleanQuery}`;
  }
}

// Parse and reconstruct connection string with proper URL encoding
connectionString = parseAndReconstructConnectionUrl(connectionString);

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
  // Connection pool settings optimized for cloud databases (Aiven)
  connectionTimeoutMillis: 10000, // 10 seconds to establish connection (reduced from 30s)
  idleTimeoutMillis: 20000,       // Close idle connections after 20 seconds (reduced from 30s)
  max: 20,                        // Increased max connections to handle concurrent operations
  min: 2,                         // Keep minimum 2 connections ready (prevents connection churn)
  allowExitOnIdle: true,          // Allow process to exit when idle
  // TCP keepalive settings - critical for cloud-hosted databases
  keepAlive: true,                // Enable TCP keepalive
  keepAliveInitialDelayMillis: 10000, // Start keepalive after 10 seconds of idle
  // Application name for easier debugging in database logs
  application_name: 'linkedin-be',
});

// Handle pool errors to prevent crashes - attempt reconnection
pool.on('error', (err) => {
  console.error('PostgreSQL pool error:', err.message);
  // Don't crash on connection errors - the pool will create new connections as needed
  // Log additional info for debugging cloud DB issues
  console.error('Pool status - total:', pool.totalCount, 'idle:', pool.idleCount, 'waiting:', pool.waitingCount);
  
  // If we're hitting connection limits, try to close idle connections
  if (err.message.includes('Too many') || err.message.includes('connection')) {
    console.warn('[Database] Connection pool exhausted, attempting cleanup...');
    // The pool will automatically manage connections, but we log for monitoring
  }
});

// Monitor pool health
setInterval(() => {
  if (pool.totalCount > 15 || pool.waitingCount > 0) {
    console.warn(`[Database] Pool status - total: ${pool.totalCount}, idle: ${pool.idleCount}, waiting: ${pool.waitingCount}`);
  }
}, 30000); // Check every 30 seconds

// Log connection events for debugging
pool.on('connect', (client: PoolClient) => {
  console.log('PostgreSQL connection established');
  // Set connection-level settings on each new connection
  // These settings help prevent hanging queries and connection drops
  Promise.all([
    // Statement timeout - kill queries after 30 seconds
    client.query('SET statement_timeout = 30000'),
    // Lock timeout - don't wait more than 10 seconds for locks
    client.query('SET lock_timeout = 10000'),
    // Idle in transaction timeout - kill transactions idle for more than 60 seconds
    client.query('SET idle_in_transaction_session_timeout = 60000'),
  ]).catch((err) => {
    console.warn('Failed to set connection parameters:', err.message);
  });
});

pool.on('remove', () => {
  console.log('PostgreSQL connection removed from pool');
});

const adapter = new PrismaPg(pool);

export const prisma = new PrismaClient({ adapter });

/**
 * Check if an error is a transient connection error that should be retried
 */
function isTransientConnectionError(error: unknown): boolean {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return (
      message.includes('connection terminated') ||
      message.includes('connection timeout') ||
      message.includes('connection refused') ||
      message.includes('connection reset') ||
      message.includes('econnreset') ||
      message.includes('econnrefused') ||
      message.includes('etimedout') ||
      message.includes('network') ||
      message.includes('socket hang up') ||
      message.includes('socket timeout') ||
      message.includes('sockettimeout') ||
      (message.includes('unknown variant') && message.includes('timeout'))
    );
  }
  
  // Check for Prisma error codes that indicate connection issues
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String(error.code);
    return (
      code === 'P1001' || // Can't reach database server
      code === 'P1002' || // Connection timeout
      code === 'P1008' || // Operations timed out
      code === 'P1017'    // Server has closed the connection
    );
  }
  
  // Handle Prisma errors with "unknown variant SocketTimeout" - this is a socket timeout
  if (error && typeof error === 'object') {
    const errorStr = JSON.stringify(error).toLowerCase();
    if (errorStr.includes('sockettimeout') || errorStr.includes('socket timeout')) {
      return true;
    }
    
    // Check for the specific Prisma error message about unknown variant
    if ('message' in error) {
      const msg = String(error.message).toLowerCase();
      if (msg.includes('unknown variant') && msg.includes('timeout')) {
        return true;
      }
    }
  }
  
  return false;
}

/**
 * Execute a database operation with automatic retry for transient connection errors.
 * Use this wrapper for important database operations that might fail due to stale connections.
 * 
 * @param operation - The async database operation to execute
 * @param maxRetries - Maximum number of retry attempts (default: 5 for better resilience)
 * @param baseDelay - Initial delay between retries in ms (default: 1000)
 * @returns The result of the operation
 * @throws The last error if all retries fail
 * 
 * @example
 * const users = await withRetry(() => prisma.user.findMany());
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 5,
  baseDelay = 1000
): Promise<T> {
  let lastError: Error | undefined;
  
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      
      if (isTransientConnectionError(error) && attempt < maxRetries) {
        // Calculate delay with exponential backoff (max 10 seconds)
        const delay = Math.min(baseDelay * Math.pow(2, attempt - 1), 10000);
        
        console.warn(
          `[Database] Transient connection error on attempt ${attempt}/${maxRetries}. ` +
          `Pool status - total: ${pool.totalCount}, idle: ${pool.idleCount}, waiting: ${pool.waitingCount}. ` +
          `Retrying in ${delay}ms... Error: ${lastError.message}`
        );
        
        // On connection timeout errors, try to release stale connections
        if (lastError.message.toLowerCase().includes('timeout') || 
            lastError.message.toLowerCase().includes('terminated')) {
          console.warn('[Database] Attempting to recover pool from stale connections...');
          // The pool will automatically handle connection recovery
        }
        
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }
      
      throw error;
    }
  }
  
  throw lastError;
}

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

// Helper function to get PostgreSQL version
export async function getPostgreSQLVersion(): Promise<string | null> {
  try {
    const client = await pool.connect();
    const result = await client.query('SELECT version()');
    client.release();
    const version = result.rows[0]?.version || null;
    return version;
  } catch (error) {
    console.error('Error getting PostgreSQL version:', error);
    return null;
  }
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
