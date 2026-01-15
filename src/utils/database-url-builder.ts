/**
 * Database URL Builder Utility
 * Helper functions to construct PostgreSQL connection URLs for AWS RDS
 */

export interface AwsRdsConnectionParams {
  username: string;
  password: string;
  endpoint: string; // e.g., "mydb.abc123.us-east-1.rds.amazonaws.com"
  database: string; // Database name
  port?: number; // Default: 5432
  sslMode?: 'require' | 'prefer' | 'allow' | 'disable' | 'verify-ca' | 'verify-full'; // Default: 'require'
}

/**
 * Build PostgreSQL connection URL for AWS RDS
 * 
 * @param params - Connection parameters
 * @returns PostgreSQL connection URL string
 * 
 * @example
 * const url = buildAwsRdsUrl({
 *   username: 'admin',
 *   password: 'mypassword123',
 *   endpoint: 'mydb.abc123.us-east-1.rds.amazonaws.com',
 *   database: 'mydatabase',
 *   port: 5432,
 *   sslMode: 'require'
 * });
 * // Returns: postgresql://admin:mypassword123@mydb.abc123.us-east-1.rds.amazonaws.com:5432/mydatabase?sslmode=require
 */
export function buildAwsRdsUrl(params: AwsRdsConnectionParams): string {
  const {
    username,
    password,
    endpoint,
    database,
    port = 5432,
    sslMode = 'require'
  } = params;

  // URL encode username and password to handle special characters
  const encodedUsername = encodeURIComponent(username);
  const encodedPassword = encodeURIComponent(password);

  // Build the connection URL
  const url = `postgresql://${encodedUsername}:${encodedPassword}@${endpoint}:${port}/${database}?sslmode=${sslMode}`;

  return url;
}

/**
 * Build PostgreSQL connection URL from environment variables
 * Useful for constructing DATABASE_URL from separate env vars
 * 
 * @param env - Environment variables object (defaults to process.env)
 * @returns PostgreSQL connection URL string or null if required vars are missing
 * 
 * @example
 * // Set these environment variables:
 * // DB_USERNAME=admin
 * // DB_PASSWORD=mypassword123
 * // DB_ENDPOINT=mydb.abc123.us-east-1.rds.amazonaws.com
 * // DB_NAME=mydatabase
 * // DB_PORT=5432 (optional)
 * 
 * const url = buildAwsRdsUrlFromEnv();
 */
export function buildAwsRdsUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const username = env.DB_USERNAME || env.DATABASE_USERNAME;
  const password = env.DB_PASSWORD || env.DATABASE_PASSWORD;
  const endpoint = env.DB_ENDPOINT || env.DATABASE_ENDPOINT || env.DB_HOST || env.DATABASE_HOST;
  const database = env.DB_NAME || env.DATABASE_NAME || env.DB_DATABASE || env.DATABASE_DATABASE;
  const port = env.DB_PORT || env.DATABASE_PORT || '5432';
  const sslMode = env.DB_SSLMODE || env.DATABASE_SSLMODE || 'require';

  if (!username || !password || !endpoint || !database) {
    console.error('❌ Missing required database connection parameters:');
    if (!username) console.error('   - DB_USERNAME or DATABASE_USERNAME');
    if (!password) console.error('   - DB_PASSWORD or DATABASE_PASSWORD');
    if (!endpoint) console.error('   - DB_ENDPOINT or DATABASE_ENDPOINT or DB_HOST');
    if (!database) console.error('   - DB_NAME or DATABASE_NAME or DB_DATABASE');
    return null;
  }

  return buildAwsRdsUrl({
    username,
    password,
    endpoint,
    database,
    port: parseInt(port, 10),
    sslMode: sslMode as AwsRdsConnectionParams['sslMode'],
  });
}

/**
 * Parse and validate a PostgreSQL connection URL
 * 
 * @param url - Connection URL string
 * @returns Parsed connection parameters or null if invalid
 */
export function parsePostgresUrl(url: string): AwsRdsConnectionParams | null {
  try {
    const parsed = new URL(url);
    
    if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
      console.error('❌ Invalid protocol. Expected postgresql:// or postgres://');
      return null;
    }

    const username = decodeURIComponent(parsed.username);
    const password = decodeURIComponent(parsed.password);
    const endpoint = parsed.hostname;
    const port = parsed.port ? parseInt(parsed.port, 10) : 5432;
    const database = parsed.pathname.slice(1); // Remove leading '/'
    const sslMode = parsed.searchParams.get('sslmode') || 'require';

    if (!username || !password || !endpoint || !database) {
      console.error('❌ Missing required connection parameters in URL');
      return null;
    }

    return {
      username,
      password,
      endpoint,
      database,
      port,
      sslMode: sslMode as AwsRdsConnectionParams['sslMode'],
    };
  } catch (error) {
    console.error('❌ Failed to parse connection URL:', error);
    return null;
  }
}

/**
 * Example usage and test function
 */
export function exampleUsage() {
  console.log('📝 AWS RDS PostgreSQL Connection URL Examples:\n');

  // Example 1: Direct construction
  const url1 = buildAwsRdsUrl({
    username: 'admin',
    password: 'mypassword123',
    endpoint: 'mydb.abc123.us-east-1.rds.amazonaws.com',
    database: 'mydatabase',
    port: 5432,
    sslMode: 'require'
  });
  console.log('Example 1 (Direct):');
  console.log(url1);
  console.log();

  // Example 2: With special characters in password
  const url2 = buildAwsRdsUrl({
    username: 'admin',
    password: 'p@ssw0rd#123!',
    endpoint: 'mydb.abc123.us-east-1.rds.amazonaws.com',
    database: 'mydatabase',
  });
  console.log('Example 2 (Special characters in password):');
  console.log(url2);
  console.log();

  // Example 3: Parse a URL
  const parsed = parsePostgresUrl(url1);
  if (parsed) {
    console.log('Example 3 (Parsed URL):');
    console.log(JSON.stringify(parsed, null, 2));
  }
}

