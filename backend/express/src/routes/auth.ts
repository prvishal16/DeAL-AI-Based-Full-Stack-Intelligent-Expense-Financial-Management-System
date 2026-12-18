import { Router } from 'express';
import { login, logout, me, refresh, register } from '../controllers/authController';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../middleware/error';
import { authLimiter } from '../middleware/rateLimit';

export const authRouter = Router();

authRouter.post('/register', authLimiter, asyncHandler(register));
authRouter.post('/login', authLimiter, asyncHandler(login));
authRouter.post('/refresh', authLimiter, asyncHandler(refresh));
authRouter.get('/me', requireAuth, asyncHandler(me));
authRouter.post('/logout', asyncHandler(logout));
