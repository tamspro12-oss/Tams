import { useState, useEffect, useCallback } from 'react';
import { useOnlineStatus } from './useOnlineStatus';
import {
  getOfflineQueue,
  getQueueCount,
} from '@/lib/offlineQueue';

export function useOfflineQueue() {
  const [pendingCount, setPendingCount] = useState(getQueueCount());
  const [isSyncing] = useState(false);
  const isOnline = useOnlineStatus();

  // Listen for queue updates
  useEffect(() => {
    const handleQueueUpdate = (e: CustomEvent) => {
      setPendingCount(e.detail.count);
    };

    window.addEventListener('offlineQueueUpdated', handleQueueUpdate as EventListener);
    return () => {
      window.removeEventListener('offlineQueueUpdated', handleQueueUpdate as EventListener);
    };
  }, []);

  // Automatic replay is intentionally disabled to prevent raw unvalidated writes.
  const syncQueue = useCallback(async () => {
    const queue = getOfflineQueue();
    if (queue.length > 0) {
      console.warn(
        `[OfflineQueue] Automatic replay is disabled; ${queue.length} queued item(s) were not replayed.`
      );
    }
  }, []);

  useEffect(() => {
    if (isOnline && pendingCount > 0) {
      console.warn(
        `[OfflineQueue] Automatic replay is disabled; ${pendingCount} pending item(s) remain in local queue.`
      );
    }
  }, [isOnline, pendingCount]);

  return {
    pendingCount,
    isSyncing,
    syncQueue,
    hasPendingChanges: pendingCount > 0,
  };
}
