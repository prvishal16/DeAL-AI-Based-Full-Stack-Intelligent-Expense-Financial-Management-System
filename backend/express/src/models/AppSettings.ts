import mongoose, { Schema, type Model } from 'mongoose';

const settingsSchema = new Schema({
  id: { type: String, required: true },
  userId: { type: String, required: true, unique: true, index: true },
  updatedAt: { type: String, required: true },
  deletedAt: { type: String, default: null },
}, { strict: false, versionKey: false, timestamps: false });

export const AppSettings: Model<Record<string, unknown>> = mongoose.models.AppSettings
  ?? mongoose.model('AppSettings', settingsSchema);
