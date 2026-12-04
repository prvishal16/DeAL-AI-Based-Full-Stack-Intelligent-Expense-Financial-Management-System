import mongoose, { type Model } from 'mongoose';
import { resourceSchema } from './resourceSchema';

export const Loan: Model<Record<string, unknown>> = mongoose.models.Loan
  ?? mongoose.model('Loan', resourceSchema);
