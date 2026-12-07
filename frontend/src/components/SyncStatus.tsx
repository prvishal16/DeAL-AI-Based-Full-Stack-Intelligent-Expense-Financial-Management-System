import { Cloud, CloudOff, RefreshCcw } from 'lucide-react';
import { useCloudSync } from '../hooks/useCloudSync';
import { useOnline } from '../hooks/useOnline';

export function SyncStatus() {
  const { status, session, syncing, pending, lastSyncAt, backend } = useCloudSync();
  const online = useOnline();
  const synced = Boolean(session) && status === 'online' && !syncing;
  const label = syncing
    ? 'Syncing…'
    : synced
      ? 'Online · synced with cloud'
      : session && !online
        ? `Offline · ${pending} queued`
        : session
          ? 'Local only · cloud queued'
          : online && status === 'online'
            ? 'Online · cloud ready'
            : 'Offline · local only';
  const title = [
    backend
      ? `${backend.provider === 'fastapi' ? 'FastAPI' : backend.provider === 'node' ? 'Node/Express' : 'Backend'} at ${backend.url}`
      : 'Local IndexedDB mode',
    lastSyncAt ? `Last sync ${new Date(lastSyncAt).toLocaleString()}` : 'No cloud sync yet',
    pending > 0 ? `${pending} queued change(s)` : 'Queue empty',
  ].join(' · ');
  const Icon = syncing ? RefreshCcw : synced ? Cloud : online && status === 'online' ? Cloud : CloudOff;
  return (
    <div
      className={`status-pill ${synced || (online && status === 'online') ? 'online' : 'offline'} ${syncing ? 'syncing' : ''}`}
      title={title}
      role="status"
    >
      <Icon size={14} aria-hidden="true" className={syncing ? 'spin' : undefined} />
      <span>{label}</span>
    </div>
  );
}
