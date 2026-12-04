import { Schema } from 'mongoose';

export const resourceSchema = new Schema({
  id: { type: String, required: true },
  userId: { type: String, required: true, index: true },
  name: { type: String },
  updatedAt: { type: String, required: true },
  createdAt: { type: String },
  deletedAt: { type: String, default: null },
}, { strict: false, versionKey: false, timestamps: false });

resourceSchema.index({ userId: 1, id: 1 }, { unique: true });
resourceSchema.index({ userId: 1, updatedAt: -1 });
