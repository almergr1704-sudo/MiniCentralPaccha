import { useCallback, useEffect, useState } from 'react';
import { onSnapshotsInSync } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  getAllPendingReadings,
  PendingOfflineReading,
  subscribeOfflineQueue,
} from '../lib/offlineQueue';

export type SyncStatus = 'offline' | 'syncing' | 'synced' | 'conflict';

export function useFirestoreSyncStatus() {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [firestoreInSync, setFirestoreInSync] = useState<boolean>(true);
  const [pendingReadings, setPendingReadings] = useState<PendingOfflineReading[]>([]);

  const refreshQueue = useCallback(async () => {
    const list = await getAllPendingReadings();
    setPendingReadings(list);
  }, []);

  useEffect(() => {
    void refreshQueue();
    const unsubQueue = subscribeOfflineQueue(() => {
      void refreshQueue();
    });

    const handleOnline = () => {
      setIsOnline(true);
      setFirestoreInSync(false);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const unsubSync = onSnapshotsInSync(db, () => {
      setFirestoreInSync(true);
    });

    return () => {
      unsubQueue();
      unsubSync();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refreshQueue]);

  const hasConflict = pendingReadings.some((item) => item.status === 'CONFLICT');
  const hasPendingQueue = pendingReadings.some(
    (item) => item.status === 'PENDING' || item.status === 'SYNCING'
  );

  let status: SyncStatus = 'synced';
  if (!isOnline) {
    status = 'offline';
  } else if (hasConflict) {
    status = 'conflict';
  } else if (!firestoreInSync || hasPendingQueue) {
    status = 'syncing';
  }

  return {
    isOnline,
    status,
    pendingReadings,
    pendingCount: pendingReadings.length,
    conflictCount: pendingReadings.filter((r) => r.status === 'CONFLICT').length,
    refreshQueue,
  };
}
