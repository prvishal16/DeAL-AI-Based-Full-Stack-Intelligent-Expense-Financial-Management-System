import mongoose, { type Model } from 'mongoose';
import { resourceSchema } from './resourceSchema';

export const RecurringItem: Model<Record<string, unknown>> = mongoose.models.RecurringItem
  ?? mongoose.model('RecurringItem', resourceSchema);
