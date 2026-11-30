export interface PendingOfflineReading {
  id: string;
  codigoSuministro: string;
  clientId: string;
  clientName: string;
  medidorId?: string;
  mes: string;
  fechaLectura: string;
  lecturaAnterior: number;
  lecturaActual: number;
  reinicioMedidor: boolean;
  lecturaMaximaUtilizada?: number;
  kwh: number;
  montoCalculado: number;
  exoneradoComite?: boolean;
  diasExonerados?: number;
  descuentoExoneracion?: number;
  observacion?: string;
  esRetroactiva?: boolean;
  motivoRetroactiva?: string;
  createdByUid: string;
  createdAtLima: string;
  photoBlob?: Blob | null;
  photoName?: string;
  status: 'PENDING' | 'SYNCING' | 'CONFLICT' | 'ERROR';
  errorMessage?: string;
}

const DB_NAME = 'paccha_offline_store';
const DB_VERSION = 1;
const STORE_NAME = 'pending_readings';
const QUEUE_EVENT = 'paccha-offline-queue-changed';

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function notifyQueueChange(): void {
  window.dispatchEvent(new CustomEvent(QUEUE_EVENT));
}

export function subscribeOfflineQueue(callback: () => void): () => void {
  const handler = () => callback();
  window.addEventListener(QUEUE_EVENT, handler);
  return () => window.removeEventListener(QUEUE_EVENT, handler);
}

export async function getAllPendingReadings(): Promise<PendingOfflineReading[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as PendingOfflineReading[]) || [];
        items.sort((a, b) => a.createdAtLima.localeCompare(b.createdAtLima));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function savePendingReading(item: PendingOfflineReading): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  notifyQueueChange();
}

export async function removePendingReading(id: string): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  notifyQueueChange();
}
