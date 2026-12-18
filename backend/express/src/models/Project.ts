import mongoose, { type Model } from 'mongoose';
import { resourceSchema } from './resourceSchema';

export const Project: Model<Record<string, unknown>> = mongoose.models.Project
  ?? mongoose.model('Project', resourceSchema);
