import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  APP_BASE_URL: z
    .string()
    .url()
    .default('http://localhost:3000')
    .transform((value) => value.replace(/\/+$/, '')),
  IP_HASH_SALT: z.string().min(8).default('change-me-in-production'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  // Secret used to sign access tokens. Generate one with: openssl rand -hex 32
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters').optional(),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900), // 15 minutes
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
});

const env = { ...process.env };

// Tests wipe tables, so they must never run against the main database.
if (env.NODE_ENV === 'test' && env.TEST_DATABASE_URL) {
  env.DATABASE_URL = env.TEST_DATABASE_URL;
}

const parsed = schema.safeParse(env);

if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
  throw new Error(`Invalid environment configuration:\n  ${problems}`);
}

const data = parsed.data;

// A real secret is mandatory in production. In development and tests a fixed fallback keeps setup easy.
if (!data.JWT_SECRET && data.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET is required in production (generate one with: openssl rand -hex 32)');
}

export const config = {
  ...data,
  JWT_SECRET: data.JWT_SECRET ?? 'dev-only-secret-do-not-use-in-production-0000',
};
