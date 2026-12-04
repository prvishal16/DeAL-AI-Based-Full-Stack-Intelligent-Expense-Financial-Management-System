import mongoose, { type Model } from 'mongoose';
import { resourceSchema } from './resourceSchema';

export const Category: Model<Record<string, unknown>> = mongoose.models.Category
  ?? mongoose.model('Category', resourceSchema);
