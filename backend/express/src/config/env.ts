import dotenv from 'dotenv';

dotenv.config();

function required(name: string, fallback?: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable: ${name}`);
}

const nodeEnv = process.env.NODE_ENV ?? 'development';

export const env = {
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: Number(process.env.PORT ?? 3000),
  mongodbUri: required('MONGODB_URI', nodeEnv === 'production' ? undefined : ''),
  accessSecret: required('JWT_ACCESS_SECRET', nodeEnv === 'production' ? undefined : 'dev-access-secret-change-me'),
  refreshSecret: required('JWT_REFRESH_SECRET', nodeEnv === 'production' ? undefined : 'dev-refresh-secret-change-me'),
  accessExpires: process.env.JWT_ACCESS_EXPIRES?.trim() || '15m',
  refreshExpires: process.env.JWT_REFRESH_EXPIRES?.trim() || '7d',
  frontendOrigins: (process.env.FRONTEND_URL ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean),
  cookieDomain: process.env.COOKIE_DOMAIN?.trim() || undefined,
  stripeSecretKey: process.env.STRIPE_SECRET_KEY?.trim() ?? '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? '',
};

if (!env.mongodbUri && !env.isProduction) {
  console.warn('[deal-api] MONGODB_URI is empty. Database endpoints will fail until it is configured.');
}
if (!env.stripeSecretKey) {
  console.warn('[deal-api] STRIPE_SECRET_KEY is empty. Payment endpoints return 503.');
}

export const allowedOrigins = Array.from(new Set([
  ...env.frontendOrigins,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]));
