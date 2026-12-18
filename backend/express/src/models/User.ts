import mongoose, { Schema, type Model } from 'mongoose';

export interface IUser {
  email: string;
  name: string;
  passwordHash: string;
  plan: 'free' | 'supporter' | 'pro' | 'plus' | 'lifetime';
  stripeCustomerId?: string;
  subscriptionStatus?: string;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  passwordHash: { type: String, required: true, select: false },
  plan: { type: String, enum: ['free', 'supporter', 'pro', 'plus', 'lifetime'], default: 'free' },
  stripeCustomerId: { type: String, index: true },
  subscriptionStatus: { type: String },
}, { timestamps: true, versionKey: false });

export const User: Model<IUser> = mongoose.models.User ?? mongoose.model<IUser>('User', userSchema);

