import { Router } from 'express';
import { batch, exportAll, status } from '../controllers/syncController';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../middleware/error';

export const syncRouter = Router();

syncRouter.use(requireAuth);
syncRouter.post('/batch', asyncHandler(batch));
syncRouter.get('/export', asyncHandler(exportAll));
syncRouter.get('/status', asyncHandler(status));
