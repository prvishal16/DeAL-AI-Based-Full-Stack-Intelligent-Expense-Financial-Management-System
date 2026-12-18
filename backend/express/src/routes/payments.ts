import { Router } from 'express';
import { createCheckout, createIntent, createPortal, listPaymentMethods, listPlans } from '../controllers/paymentsController';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../middleware/error';

export const paymentRouter = Router();

paymentRouter.get('/plans', listPlans);
paymentRouter.get('/methods', listPaymentMethods);
paymentRouter.post('/create-intent', requireAuth, asyncHandler(createIntent));
paymentRouter.post('/create-checkout-session', requireAuth, asyncHandler(createCheckout));
paymentRouter.post('/create-checkout', requireAuth, asyncHandler(createCheckout));
paymentRouter.post('/portal', requireAuth, asyncHandler(createPortal));
