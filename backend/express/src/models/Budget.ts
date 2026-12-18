import mongoose, { type Model } from 'mongoose';
import { resourceSchema } from './resourceSchema';

export const Budget: Model<Record<string, unknown>> = mongoose.models.Budget
  ?? mongoose.model('Budget', resourceSchema);
