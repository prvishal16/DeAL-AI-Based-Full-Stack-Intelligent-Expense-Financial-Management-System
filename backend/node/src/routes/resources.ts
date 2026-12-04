import { Router } from 'express';
import type { Model } from 'mongoose';
import { createResourceController } from '../controllers/resourceController';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../middleware/error';
import { Account } from '../models/Account';
import { Budget } from '../models/Budget';
import { Category } from '../models/Category';
import { Loan } from '../models/Loan';
import { Project } from '../models/Project';
import { RecurringItem } from '../models/RecurringItem';

function makeRouter(model: Model<Record<string, unknown>>): Router {
  const controller = createResourceController(model);
  const router = Router();
  router.use(requireAuth);
  router.get('/', asyncHandler(controller.list));
  router.post('/', asyncHandler(controller.create));
  router.put('/:id', asyncHandler(controller.update));
  router.patch('/:id', asyncHandler(controller.update));
  router.delete('/:id', asyncHandler(controller.remove));
  return router;
}

export const categoryRouter = makeRouter(Category);
export const accountRouter = makeRouter(Account);
export const budgetRouter = makeRouter(Budget);
export const projectRouter = makeRouter(Project);
export const recurringRouter = makeRouter(RecurringItem);
export const loanRouter = makeRouter(Loan);
