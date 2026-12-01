import { describe, expect, it } from 'vitest';
import {
  buildChainedAuditHash,
  GENESIS_HASH,
  verifyAuditChain,
} from '../../services/auditService';
import type { AuditLogRecord } from '../../schemas';

async function makeLog(params: {
  id: string;
  previousHash: string;
  uid?: string;
  rol?: AuditLogRecord['rol'];
  accion?: AuditLogRecord['accion'];
  modulo?: AuditLogRecord['modulo'];
  documentoAfectado?: string;
  valoresDespues?: Record<string, unknown> | null;
  fechaLima: string;
  timestampMs?: number;
}): Promise<AuditLogRecord> {
  const uid = params.uid ?? 'uid_admin';
  const rol = params.rol ?? 'ADMIN';
  const accion = params.accion ?? 'ACTUALIZAR';
  const modulo = params.modulo ?? 'CLIENTES';
  const documentoAfectado = params.documentoAfectado ?? `clients/${params.id}`;
  const valoresAntes = null;
  const valoresDespues = params.valoresDespues ?? { ok: true };

  const hash = await buildChainedAuditHash({
    previousHash: params.previousHash,
    uid,
    rol,
    accion,
    modulo,
    documentoAfectado,
    valoresAntes,
    valoresDespues,
    fechaLima: params.fechaLima,
  });

  return {
    id: params.id,
    uid,
    rol,
    accion,
    modulo,
    documentoAfectado,
    valoresAntes,
    valoresDespues,
    fechaLima: params.fechaLima,
    previousHash: params.previousHash,
    hash,
    timestamp: params.timestampMs ? { toMillis: () => params.timestampMs! } : params.fechaLima,
  };
}

describe('verifyAuditChain — Concurrencia y bifurcación DAG', () => {
  it('valida bifurcación legítima por escrituras concurrentes que comparten el mismo previousHash', async () => {
    const log1 = await makeLog({
      id: 'log_1',
      previousHash: GENESIS_HASH,
      fechaLima: '2026-03-20T10:00:00-05:00',
    });

    // Dos escritores simultáneos leyeron log1.hash y bifurcaron desde log1.hash
    const branchA = await makeLog({
      id: 'log_2a',
      previousHash: log1.hash,
      uid: 'uid_admin',
      documentoAfectado: 'clients/c1',
      fechaLima: '2026-03-20T10:00:05-05:00',
    });
    const branchB = await makeLog({
      id: 'log_2b',
      previousHash: log1.hash,
      uid: 'uid_tesorero',
      rol: 'TESORERO',
      documentoAfectado: 'transactions/t1',
      fechaLima: '2026-03-20T10:00:06-05:00',
    });

    // Un siguiente registro continúa desde cualquiera de las ramas verificadas
    const log3 = await makeLog({
      id: 'log_3',
      previousHash: branchA.hash,
      fechaLima: '2026-03-20T10:00:10-05:00',
    });

    const summary = await verifyAuditChain([log3, branchB, log1, branchA]);

    expect(summary.isValid).toBe(true);
    expect(summary.brokenCount).toBe(0);
    expect(summary.validCount).toBe(4);
    expect(summary.concurrentBranches).toBe(2);
  });

  it('ordena topológicamente registros en el mismo segundo antes de verificar el enlace', async () => {
    const parent = await makeLog({
      id: 'z_parent',
      previousHash: GENESIS_HASH,
      fechaLima: '2026-03-20T11:00:00-05:00',
    });
    const child = await makeLog({
      id: 'a_child', // ID lexicográficamente menor para forzar desorden si solo se ordenara por ID
      previousHash: parent.hash,
      fechaLima: '2026-03-20T11:00:00-05:00',
    });

    const summary = await verifyAuditChain([child, parent]);

    expect(summary.isValid).toBe(true);
    expect(summary.brokenCount).toBe(0);
    expect(summary.validCount).toBe(2);
  });

  it('detecta manipulación de contenido y enlaces previousHash huérfanos/forjados', async () => {
    const log1 = await makeLog({
      id: 'log_1',
      previousHash: GENESIS_HASH,
      fechaLima: '2026-03-20T12:00:00-05:00',
    });
    const tampered = await makeLog({
      id: 'log_tampered',
      previousHash: log1.hash,
      fechaLima: '2026-03-20T12:00:02-05:00',
    });
    tampered.valoresDespues = { monto: 999999 }; // Alteración posterior al hash

    const forgedLink = await makeLog({
      id: 'log_forged',
      previousHash: 'f'.repeat(64), // Hash inexistente en la cadena
      fechaLima: '2026-03-20T12:00:05-05:00',
    });

    const summary = await verifyAuditChain([log1, tampered, forgedLink]);

    expect(summary.isValid).toBe(false);
    expect(summary.validCount).toBe(1);
    expect(summary.brokenCount).toBe(2);
    expect(summary.resultsById['log_tampered'].valid).toBe(false);
    expect(summary.resultsById['log_forged'].valid).toBe(false);
  });
});
