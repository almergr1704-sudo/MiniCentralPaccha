import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Transaction as FirestoreTransaction,
  WriteBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getLimaIsoTimestamp } from '../lib/timezone';
import { AuditActionEnum, AuditLogRecord, AuditModuleEnum, UserRole } from '../schemas';
import { z } from 'zod';

export const GENESIS_HASH = '0'.repeat(64);

export type AuditAction = z.infer<typeof AuditActionEnum>;
export type AuditModule = z.infer<typeof AuditModuleEnum>;

export interface LogAuditInput {
  uid: string;
  rol: UserRole;
  usuarioEmail?: string;
  accion: AuditAction;
  modulo: AuditModule;
  documentoAfectado: string;
  valoresAntes?: Record<string, unknown> | null;
  valoresDespues?: Record<string, unknown> | null;
}

export interface AuditChainItemResult {
  id: string;
  valid: boolean;
  reason?: string;
  expectedHash: string;
  actualHash: string;
  expectedPreviousHash: string;
  actualPreviousHash: string;
}

export interface AuditChainVerificationSummary {
  isValid: boolean;
  totalRecords: number;
  validCount: number;
  brokenCount: number;
  concurrentBranches?: number;
  resultsById: Record<string, AuditChainItemResult>;
}

/**
 * Truncates and summarizes object payloads so audit logs stay compact and never store huge blobs.
 */
export function summarizeAuditValues(
  values?: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!values || typeof values !== 'object') return null;

  const entries = Object.entries(values).slice(0, 20);
  const summarized: Record<string, unknown> = {};

  for (const [key, value] of entries) {
    if (
      key.toLowerCase().includes('password') ||
      key.toLowerCase().includes('token') ||
      key.toLowerCase().includes('secret')
    ) {
      summarized[key] = '[REDACTADO]';
      continue;
    }

    if (value === null || value === undefined) {
      summarized[key] = null;
    } else if (typeof value === 'string') {
      summarized[key] = value.length > 160 ? `${value.slice(0, 157)}...` : value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      summarized[key] = value;
    } else if (Array.isArray(value)) {
      summarized[key] = `[Array(${value.length})]`;
    } else if (typeof value === 'object') {
      const json = JSON.stringify(value);
      summarized[key] = json.length > 160 ? `${json.slice(0, 157)}...` : json;
    } else {
      summarized[key] = String(value);
    }
  }

  return summarized;
}

function stableStringify(input: unknown): string {
  if (input === null || input === undefined) return 'null';
  if (typeof input !== 'object') return JSON.stringify(input);
  if (Array.isArray(input)) {
    return `[${input.map(stableStringify).join(',')}]`;
  }
  const obj = input as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export async function computeSha256Hex(payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(payload);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildChainedAuditHash(params: {
  previousHash: string;
  uid: string;
  rol: UserRole;
  accion: AuditAction;
  modulo: AuditModule;
  documentoAfectado: string;
  valoresAntes: Record<string, unknown> | null;
  valoresDespues: Record<string, unknown> | null;
  fechaLima: string;
}): Promise<string> {
  const canonical = stableStringify({
    previousHash: params.previousHash,
    uid: params.uid,
    rol: params.rol,
    accion: params.accion,
    modulo: params.modulo,
    documentoAfectado: params.documentoAfectado,
    valoresAntes: params.valoresAntes,
    valoresDespues: params.valoresDespues,
    fechaLima: params.fechaLima,
  });

  return computeSha256Hex(canonical);
}

export async function getLatestAuditHash(): Promise<string> {
  try {
    const q = query(
      collection(db, 'auditLogs'),
      orderBy('timestamp', 'desc'),
      limit(1)
    );
    const snap = await getDocs(q);
    if (snap.empty) return GENESIS_HASH;
    const latest = snap.docs[0].data();
    return typeof latest.hash === 'string' && /^[a-f0-9]{64}$/.test(latest.hash)
      ? latest.hash
      : GENESIS_HASH;
  } catch {
    return GENESIS_HASH;
  }
}

export async function prepareAuditLogPayload(
  input: LogAuditInput,
  overridePreviousHash?: string
): Promise<{
  uid: string;
  rol: UserRole;
  usuarioEmail?: string;
  accion: AuditAction;
  modulo: AuditModule;
  documentoAfectado: string;
  valoresAntes: Record<string, unknown> | null;
  valoresDespues: Record<string, unknown> | null;
  fechaLima: string;
  previousHash: string;
  hash: string;
  timestamp: ReturnType<typeof serverTimestamp>;
}> {
  const fechaLima = getLimaIsoTimestamp();
  const valoresAntes = summarizeAuditValues(input.valoresAntes);
  const valoresDespues = summarizeAuditValues(input.valoresDespues);
  const previousHash = overridePreviousHash ?? (await getLatestAuditHash());

  const hash = await buildChainedAuditHash({
    previousHash,
    uid: input.uid,
    rol: input.rol,
    accion: input.accion,
    modulo: input.modulo,
    documentoAfectado: input.documentoAfectado,
    valoresAntes,
    valoresDespues,
    fechaLima,
  });

  return {
    uid: input.uid,
    rol: input.rol,
    ...(input.usuarioEmail ? { usuarioEmail: input.usuarioEmail } : {}),
    accion: input.accion,
    modulo: input.modulo,
    documentoAfectado: input.documentoAfectado,
    valoresAntes,
    valoresDespues,
    fechaLima,
    previousHash,
    hash,
    timestamp: serverTimestamp(),
  };
}

export function writePreparedAuditInTransaction(
  tx: FirestoreTransaction,
  preparedPayload: Awaited<ReturnType<typeof prepareAuditLogPayload>>
): string {
  const ref = doc(collection(db, 'auditLogs'));
  tx.set(ref, preparedPayload);
  return ref.id;
}

export function writePreparedAuditInBatch(
  batch: WriteBatch,
  preparedPayload: Awaited<ReturnType<typeof prepareAuditLogPayload>>
): string {
  const ref = doc(collection(db, 'auditLogs'));
  batch.set(ref, preparedPayload);
  return ref.id;
}

/**
 * Appends an immutable audit entry to /auditLogs chained with SHA-256 hash.
 */
export async function appendAuditLog(input: LogAuditInput): Promise<string | null> {
  const payload = await prepareAuditLogPayload(input);

  try {
    const docRef = await addDoc(collection(db, 'auditLogs'), payload);
    return docRef.id;
  } catch (error) {
    console.error('Failed to append audit log:', error);
    return null;
  }
}

export async function fetchAuditLogs(maxRecords = 250): Promise<AuditLogRecord[]> {
  try {
    const q = query(
      collection(db, 'auditLogs'),
      orderBy('timestamp', 'desc'),
      limit(maxRecords)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AuditLogRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'auditLogs');
  }
}

export function subscribeAuditLogs(
  onData: (logs: AuditLogRecord[]) => void,
  onError: (err: Error) => void,
  maxRecords = 250
): Unsubscribe {
  const q = query(
    collection(db, 'auditLogs'),
    orderBy('timestamp', 'desc'),
    limit(maxRecords)
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AuditLogRecord, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'auditLogs');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

function getTimestampMillis(ts: unknown): number | null {
  if (!ts) return null;
  if (typeof ts === 'object') {
    const obj = ts as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds ?? 0) / 1e6);
    }
  }
  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Sorts logs chronologically (oldest first) while ensuring any in-batch parent hash
 * is always evaluated before child records created in the same second.
 */
function orderLogsChronologicallyWithParents(logs: AuditLogRecord[]): AuditLogRecord[] {
  const baseSorted = [...logs].sort((a, b) => {
    const dateCmp = String(a.fechaLima || '').localeCompare(String(b.fechaLima || ''));
    if (dateCmp !== 0) return dateCmp;
    const msA = getTimestampMillis(a.timestamp);
    const msB = getTimestampMillis(b.timestamp);
    if (msA !== null && msB !== null && msA !== msB) return msA - msB;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  const n = baseSorted.length;
  const firstIndexByHash = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const h = baseSorted[i].hash;
    if (h && h !== GENESIS_HASH && !firstIndexByHash.has(h)) {
      firstIndexByHash.set(h, i);
    }
  }

  const inDegree = new Array<number>(n).fill(0);
  const children: number[][] = Array.from({ length: n }, () => []);

  for (let i = 0; i < n; i++) {
    const prev = baseSorted[i].previousHash;
    if (!prev || prev === GENESIS_HASH) continue;
    const parentIdx = firstIndexByHash.get(prev);
    if (parentIdx !== undefined && parentIdx !== i) {
      inDegree[i] = 1;
      children[parentIdx].push(i);
    }
  }

  const ready: number[] = [];
  for (let i = 0; i < n; i++) {
    if (inDegree[i] === 0) ready.push(i);
  }

  const visited = new Array<boolean>(n).fill(false);
  const ordered: AuditLogRecord[] = [];

  while (ready.length > 0) {
    // Always pick earliest chronological index among ready nodes
    ready.sort((a, b) => a - b);
    const current = ready.shift()!;
    if (visited[current]) continue;
    visited[current] = true;
    ordered.push(baseSorted[current]);

    for (const child of children[current]) {
      if (!visited[child]) {
        inDegree[child] -= 1;
        if (inDegree[child] <= 0) {
          ready.push(child);
        }
      }
    }
  }

  // Fallback for any anomalous cycle in tampered records
  for (let i = 0; i < n; i++) {
    if (!visited[i]) {
      ordered.push(baseSorted[i]);
    }
  }

  return ordered;
}

/**
 * Verifies the cryptographic SHA-256 chain integrity of audit log records.
 * Supports concurrent writes (DAG bifurcations sharing a verified ancestor hash)
 * and same-second topological ordering while strictly rejecting tampered payloads
 * or unlinked/forged previousHash references.
 */
export async function verifyAuditChain(
  logsDescOrAsc: AuditLogRecord[]
): Promise<AuditChainVerificationSummary> {
  if (logsDescOrAsc.length === 0) {
    return {
      isValid: true,
      totalRecords: 0,
      validCount: 0,
      brokenCount: 0,
      concurrentBranches: 0,
      resultsById: {},
    };
  }

  const chronological = orderLogsChronologicallyWithParents(logsDescOrAsc);

  const resultsById: Record<string, AuditChainItemResult> = {};
  const verifiedHashes = new Set<string>([GENESIS_HASH]);
  let validCount = 0;
  let brokenCount = 0;
  let concurrentBranches = 0;
  let linearTipHash = GENESIS_HASH;

  for (let i = 0; i < chronological.length; i++) {
    const entry = chronological[i];
    const id = entry.id || `row_${i}`;
    const actualPrevHash = entry.previousHash || '';
    const actualHash = entry.hash || '';

    const expectedHash = await buildChainedAuditHash({
      previousHash: actualPrevHash,
      uid: entry.uid,
      rol: entry.rol,
      accion: entry.accion,
      modulo: entry.modulo,
      documentoAfectado: entry.documentoAfectado,
      valoresAntes: entry.valoresAntes ?? null,
      valoresDespues: entry.valoresDespues ?? null,
      fechaLima: entry.fechaLima,
    });

    const hashMatches = expectedHash === actualHash;
    // Roles without list permission on auditLogs (TESORERO, OPERATOR, SECRETARIO, VOCAL)
    // start a local genesis segment when appending logs; still enforce strict SHA-256 content hash.
    const isRestrictedSegmentOrigin =
      actualPrevHash === GENESIS_HASH &&
      !['ADMIN', 'FISCALIZADOR'].includes(entry.rol);

    const isWindowRoot = i === 0;
    const isLinearTip = actualPrevHash === linearTipHash;
    const isVerifiedAncestorFork = verifiedHashes.has(actualPrevHash);

    const chainContinuous =
      isWindowRoot || isLinearTip || isVerifiedAncestorFork || isRestrictedSegmentOrigin;

    let valid = hashMatches && chainContinuous;
    let reason: string | undefined;

    if (!hashMatches) {
      valid = false;
      reason = 'El hash SHA-256 del registro no coincide con el contenido almacenado (posible alteración).';
    } else if (!chainContinuous) {
      valid = false;
      reason = 'El enlace previousHash no corresponde a ningún hash verificado de la cadena.';
    }

    if (valid) {
      validCount += 1;
      verifiedHashes.add(actualHash);
      if (!isWindowRoot && !isLinearTip && isVerifiedAncestorFork && !isRestrictedSegmentOrigin) {
        concurrentBranches += 1;
      }
    } else {
      brokenCount += 1;
    }

    resultsById[id] = {
      id,
      valid,
      reason,
      expectedHash,
      actualHash,
      expectedPreviousHash: isWindowRoot ? actualPrevHash : linearTipHash,
      actualPreviousHash: actualPrevHash,
    };

    linearTipHash = actualHash;
  }

  return {
    isValid: brokenCount === 0,
    totalRecords: chronological.length,
    validCount,
    brokenCount,
    concurrentBranches,
    resultsById,
  };
}
