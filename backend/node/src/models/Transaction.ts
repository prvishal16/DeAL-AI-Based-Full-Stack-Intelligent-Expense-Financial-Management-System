import mongoose, { Schema, type Model } from 'mongoose';

const transactionSchema = new Schema({
  id: { type: String, required: true },
  userId: { type: String, required: true, index: true },
  date: { type: String, required: true },
  type: { type: String, required: true },
  amountMinor: { type: Number, required: true },
  baseAmountMinor: { type: Number, required: true },
  currency: { type: String, required: true },
  baseCurrency: { type: String, required: true },
  accountId: { type: String },
  categoryId: { type: String },
  description: { type: String, required: true },
  merchant: { type: String },
  notes: { type: String },
  tags: { type: [String], default: [] },
  items: { type: [Schema.Types.Mixed], default: [] },
  splits: { type: [Schema.Types.Mixed], default: [] },
  importHash: { type: String, index: true },
  source: { type: String },
  receiptId: { type: String },
  recurringId: { type: String },
  loanId: { type: String },
  excludedFromReports: { type: Boolean },
  syncedToCloud: { type: Boolean },
  cloudId: { type: String },
  updatedAt: { type: String, required: true },
  createdAt: { type: String },
  deletedAt: { type: String, default: null },
}, { strict: false, versionKey: false, timestamps: false });

transactionSchema.index({ userId: 1, id: 1 }, { unique: true });
transactionSchema.index({ userId: 1, date: -1 });
transactionSchema.index({ userId: 1, importHash: 1 });
transactionSchema.index({ userId: 1, updatedAt: -1 });

export const Transaction: Model<Record<string, unknown>> = mongoose.models.Transaction
  ?? mongoose.model('Transaction', transactionSchema);
