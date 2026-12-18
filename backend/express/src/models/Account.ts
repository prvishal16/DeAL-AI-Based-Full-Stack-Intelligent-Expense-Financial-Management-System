import mongoose, { type Model } from 'mongoose';
import { resourceSchema } from './resourceSchema';

export const Account: Model<Record<string, unknown>> = mongoose.models.Account
  ?? mongoose.model('Account', resourceSchema);
