import cookieParser from 'cookie-parser';
import cors, { type CorsOptions } from 'cors';
import express from 'express';
import helmet from 'helmet';
import { allowedOrigins, env } from './config/env';
import { databaseState } from './config/db';
import { stripeWebhook } from './controllers/paymentsController';
import { errorHandler, notFound } from './middleware/error';
import { apiLimiter } from './middleware/rateLimit';
import { authRouter } from './routes/auth';
import { paymentRouter } from './routes/payments';
import {
  accountRouter,
  budgetRouter,
  categoryRouter,
  loanRouter,
  projectRouter,
  recurringRouter,
} from './routes/resources';
import { syncRouter } from './routes/sync';
import { transactionRouter } from './routes/transactions';

const corsOptions: CorsOptions = {
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error(`Origin ${origin} is not allowed by CORS.`));
  },
};

export const app = express();

app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));
app.use(cors(corsOptions));
app.use(cookieParser());

app.post(
  '/api/payments/webhook',
  express.raw({ type: 'application/json', limit: '1mb' }),
  (req, res, next) => {
    Promise.resolve(stripeWebhook(req, res)).catch(next);
  },
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'deal-expense-api',
    runtime: 'node',
    framework: 'express',
    version: process.env.npm_package_version ?? '1.0.0',
    environment: env.nodeEnv,
    database: databaseState(),
    uptime: Math.round(process.uptime()),
    time: new Date().toISOString(),
  });
});

app.get('/', (_req, res) => {
  res.json({
    service: 'DeAl expense tracker API',
    runtime: 'node',
    docs: {
      health: '/health',
      auth: '/api/auth',
      transactions: '/api/transactions',
      sync: '/api/sync',
      payments: '/api/payments',
    },
  });
});

app.use('/api', apiLimiter);
app.use('/api/auth', authRouter);
app.use('/api/transactions', transactionRouter);
app.use('/api/categories', categoryRouter);
app.use('/api/accounts', accountRouter);
app.use('/api/budgets', budgetRouter);
app.use('/api/projects', projectRouter);
app.use('/api/recurring', recurringRouter);
app.use('/api/loans', loanRouter);
app.use('/api/sync', syncRouter);
app.use('/api/payments', paymentRouter);

app.use(notFound);
app.use(errorHandler);
