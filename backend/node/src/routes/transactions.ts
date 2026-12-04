import { Router } from 'express';
import { create, getOne, list, remove, update } from '../controllers/transactionController';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../middleware/error';

export const transactionRouter = Router();

transactionRouter.use(requireAuth);
transactionRouter.get('/', asyncHandler(list));
transactionRouter.post('/', asyncHandler(create));
transactionRouter.get('/:id', asyncHandler(getOne));
transactionRouter.put('/:id', asyncHandler(update));
transactionRouter.patch('/:id', asyncHandler(update));
transactionRouter.delete('/:id', asyncHandler(remove));
