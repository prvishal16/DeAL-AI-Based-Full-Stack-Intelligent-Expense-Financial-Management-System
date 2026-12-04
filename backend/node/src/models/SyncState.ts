import mongoose, { Schema, type Model } from 'mongoose';

export interface ISyncState {
  userId: string;
  lastSyncAt: string;
  lastClient?: string;
}

const syncStateSchema = new Schema<ISyncState>({
  userId: { type: String, required: true, unique: true, index: true },
  lastSyncAt: { type: String, required: true },
  lastClient: { type: String },
}, { timestamps: true, versionKey: false });

export const SyncState: Model<ISyncState> = mongoose.models.SyncState
  ?? mongoose.model<ISyncState>('SyncState', syncStateSchema);
