import { UnipileClient } from 'unipile-node-sdk';

if (!process.env.UNIPILE_DSN) {
  throw new Error('UNIPILE_DSN environment variable is not set');
}

if (!process.env.UNIPILE_ACCESS_TOKEN) {
  throw new Error('UNIPILE_ACCESS_TOKEN environment variable is not set');
}

export const unipile = new UnipileClient(
  process.env.UNIPILE_DSN,
  process.env.UNIPILE_ACCESS_TOKEN
);


