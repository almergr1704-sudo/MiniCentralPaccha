import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  QueryDocumentSnapshot,
  DocumentData,
  runTransaction,
  startAfter,
  where,
  writeBatch,
  onSnapshot,
  Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getLimaDateString, getLimaIsoTimestamp, getLimaMonthString } from '../lib/timezone';
import { normalizarNombreApellido } from '../lib/utils';
import {
  ClientInput,
  ClientSchema,
  MedidorInput,
  MedidorSchema,
  SUPPLY_CODE_REGEX,
  SupplyInfoInput,
  SupplyInfoSchema,
  SupplyTitularHistoryInput,
  SupplyTitularHistorySchema,
  TransactionSchema,
  UserRole,
} from '../schemas';
import { allocateCounterInTransaction } from './counterService';
import {
  getLatestAuditHash,
  prepareAuditLogPayload,
  writePreparedAuditInBatch,
  writePreparedAuditInTransaction,
} from './auditService';
import {
  assertMonthOpenInTransaction,
  readResumenSnapInTransaction,
  writeResumenDeltaInTransaction,
} from './ledgerHelpers';

export type ClientRecord = ClientInput & { id: string };
export type SupplyInfoRecord = SupplyInfoInput;
export type MedidorRecord = MedidorInput & { id: string };
export type SupplyTitularRecord = SupplyTitularHistoryInput & { id: string };

export interface ActorInfo {
  uid: string;
  role: UserRole;
  email?: string;
}

export function getClientDisplayName(client?: Partial<ClientInput> | null): string {
  if (!client) return 'Sin titular';
  if (client.tipoPersona === 'EMPRESA') {
    return client.razonSocial?.trim() || 'Empresa sin razón social';
  }
  return `${client.nombres || ''} ${client.apellidos || ''}`.trim() || 'Sin nombre';
}

export function formatStructuredAddress(addr?: ClientInput['direccion'] | null): string {
  if (!addr) return '—';
  const base = `${addr.tipoVia} ${addr.nombreVia} ${addr.numeroDireccion || 'S/N'}, ${addr.sector}`;
  return addr.referenciaDireccion ? `${base} (${addr.referenciaDireccion})` : base;
}

/**
 * Subscriptions for real-time directory lookups
 */
export function subscribeSuppliesInfo(
  onData: (supplies: SupplyInfoRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'suppliesInfo'), orderBy('codigoSuministro', 'asc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as SupplyInfoRecord));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'suppliesInfo');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeMedidores(
  onData: (medidores: MedidorRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'medidores'), orderBy('numero', 'asc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MedidorRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'medidores');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeAllClients(
  onData: (clients: ClientRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'clients'), orderBy('fechaRegistro', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ClientRecord, 'id'>),
        }))
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'clients');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

/**
 * True Firestore cursor-based pagination (25 records per page)
 */
export interface CursorPageResult<T> {
  items: T[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  firstDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function fetchClientsCursorPage(params: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CursorPageResult<ClientRecord>> {
  const pageSize = params.pageSize ?? 25;
  try {
    const baseConstraints = [orderBy('fechaRegistro', 'desc'), limit(pageSize + 1)] as const;
    const q = params.cursor
      ? query(
          collection(db, 'clients'),
          orderBy('fechaRegistro', 'desc'),
          startAfter(params.cursor),
          limit(pageSize + 1)
        )
      : query(collection(db, 'clients'), ...baseConstraints);

    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items: ClientRecord[] = docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ClientRecord, 'id'>),
    }));

    return {
      items,
      firstDoc: docs[0] ?? null,
      lastDoc: docs[docs.length - 1] ?? null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'clients');
  }
}

export async function fetchSupplyTitularesHistory(
  codigoSuministro: string
): Promise<SupplyTitularRecord[]> {
  try {
    const q = query(
      collection(db, 'suppliesInfo', codigoSuministro, 'titulares'),
      orderBy('fechaInicio', 'desc')
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<SupplyTitularRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `suppliesInfo/${codigoSuministro}/titulares`);
  }
}

/**
 * Computes total pending debt (consumptions + fines) for a supply/client.
 */
export async function checkPendingDebt(params: {
  codigoSuministro: string;
  clientId: string;
}): Promise<{
  totalDebt: number;
  pendingConsumptionsCount: number;
  pendingConsumptionsDebt: number;
  pendingFinesCount: number;
  pendingFinesDebt: number;
}> {
  try {
    const [consSnap, finesSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'consumptions'),
          where('codigoSuministro', '==', params.codigoSuministro)
        )
      ),
      getDocs(
        query(collection(db, 'fines'), where('clientId', '==', params.clientId))
      ),
    ]);

    let pendingConsumptionsCount = 0;
    let pendingConsumptionsDebt = 0;
    for (const d of consSnap.docs) {
      const c = d.data();
      if ((c.estadoPago === 'PENDIENTE' || c.estadoPago === 'PARCIAL') && Number(c.saldo ?? 0) > 0) {
        pendingConsumptionsCount += 1;
        pendingConsumptionsDebt += Number(c.saldo ?? 0);
      }
    }

    let pendingFinesCount = 0;
    let pendingFinesDebt = 0;
    for (const d of finesSnap.docs) {
      const f = d.data();
      const finePending = Number(f.saldo ?? f.monto ?? 0);
      if (
        (f.estadoPago === 'PENDIENTE' || f.estadoPago === 'PARCIAL' || f.estadoPago === 'APELADA') &&
        finePending > 0
      ) {
        pendingFinesCount += 1;
        pendingFinesDebt += finePending;
      }
    }

    const totalDebt = Number((pendingConsumptionsDebt + pendingFinesDebt).toFixed(2));
    return {
      totalDebt,
      pendingConsumptionsCount,
      pendingConsumptionsDebt: Number(pendingConsumptionsDebt.toFixed(2)),
      pendingFinesCount,
      pendingFinesDebt: Number(pendingFinesDebt.toFixed(2)),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'consumptions');
  }
}

/**
 * Atomic "Nueva Venta de Servicio" Transaction
 */
export interface NewServiceSalePayload {
  clientMode: 'NEW' | 'EXISTING';
  existingClientId?: string;
  tipoPersona: 'PERSONA' | 'EMPRESA';
  nombres?: string;
  apellidoPaterno?: string;
  apellidoMaterno?: string;
  razonSocial?: string;
  dniRuc: string;
  telefono: string;
  correo?: string;
  consentimientoDatos: boolean;
  direccionCliente: ClientInput['direccion'];
  supplyCodeMode: 'AUTO' | 'MANUAL';
  manualSupplyCode?: string;
  useClientAddressForSupply: boolean;
  direccionSuministro: ClientInput['direccion'];
  tipoServicio: 'SOCIO' | 'USUARIO';
  faseSuministro: 'MONOFASICO' | 'TRIFASICO';
  medidorNumero?: string;
  medidorMarca?: string;
  medidorLecturaInicial?: number;
  medidorLecturaMaxima?: number | null;
  montoInstalacion: number;
  metodoPago: 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA';
  observaciones?: string;
}

export interface NewServiceSaleResult {
  clientId: string;
  codigoSuministro: string;
  medidorId: string | null;
  comprobante: string;
  transactionId: string;
  fechaLima: string;
  clienteNombre: string;
}

export async function executeNewSaleTransaction(
  input: NewServiceSalePayload,
  actor: ActorInfo
): Promise<NewServiceSaleResult> {
  const nowLima = getLimaIsoTimestamp();
  const todayLima = getLimaDateString();
  const cleanDni = input.dniRuc.trim();
  const cleanMeterNumber = (input.medidorNumero || '').trim().toUpperCase();
  const hasMeter = cleanMeterNumber.length > 0;
  const cleanMeterMarca = (input.medidorMarca || '').trim();

  if (hasMeter) {
    if (cleanMeterNumber.length < 3 || cleanMeterNumber.length > 40) {
      throw new Error('El número de medidor debe tener entre 3 y 40 caracteres.');
    }
    if (cleanMeterMarca.length < 2) {
      throw new Error('La marca del medidor es obligatoria (mínimo 2 caracteres).');
    }
    if (
      input.medidorLecturaMaxima != null &&
      (Number.isNaN(input.medidorLecturaMaxima) || input.medidorLecturaMaxima <= 0)
    ) {
      throw new Error('La lectura máxima del medidor debe ser mayor a 0.');
    }
  }

  // Pre-transaction uniqueness checks for DNI/RUC, manual supply code, and meter number
  if (input.clientMode === 'NEW') {
    const dniSnap = await getDocs(
      query(collection(db, 'clients'), where('dniRuc', '==', cleanDni), limit(1))
    );
    if (!dniSnap.empty) {
      throw new Error(
        `Ya existe un cliente registrado con el DNI/RUC ${cleanDni}. Selecciónelo como "Cliente existente".`
      );
    }
  }

  if (hasMeter) {
    const meterSnap = await getDocs(
      query(collection(db, 'medidores'), where('numero', '==', cleanMeterNumber), limit(1))
    );
    if (!meterSnap.empty) {
      const existingM = meterSnap.docs[0].data();
      if (existingM.estado === 'ACTIVO' || existingM.codigoSuministroActual) {
        throw new Error(
          `El medidor N° ${cleanMeterNumber} ya se encuentra registrado y asignado al suministro ${existingM.codigoSuministroActual || ''}.`
        );
      }
      throw new Error(`El medidor N° ${cleanMeterNumber} ya existe en el inventario de medidores.`);
    }
  }

  let manualCodeUpper = '';
  if (input.supplyCodeMode === 'MANUAL') {
    manualCodeUpper = (input.manualSupplyCode || '').trim().toUpperCase();
    if (!SUPPLY_CODE_REGEX.test(manualCodeUpper)) {
      throw new Error(
        'El código de suministro debe tener entre 3 y 32 caracteres alfanuméricos o guiones (ej. SUM-0001).'
      );
    }
  }

  const prevAuditHash = await getLatestAuditHash();
  const preparedNombres =
    input.tipoPersona === 'PERSONA'
      ? normalizarNombreApellido(input.nombres)
      : undefined;
  const preparedApellidos =
    input.tipoPersona === 'PERSONA'
      ? normalizarNombreApellido(
          `${input.apellidoPaterno || ''} ${input.apellidoMaterno || ''}`
        )
      : undefined;
  const preparedRazonSocial =
    input.tipoPersona === 'EMPRESA'
      ? (input.razonSocial || '').trim().toUpperCase()
      : undefined;

  const clienteDisplay =
    input.tipoPersona === 'EMPRESA'
      ? preparedRazonSocial || 'Empresa'
      : `${preparedNombres || ''} ${preparedApellidos || ''}`.trim();

  // Prepare deterministic doc refs outside tx where random IDs are needed
  const newClientRef = doc(collection(db, 'clients'));
  const newMeterRef = hasMeter ? doc(collection(db, 'medidores')) : null;
  const newTxRef = doc(collection(db, 'transactions'));
  const targetClientId =
    input.clientMode === 'EXISTING' && input.existingClientId
      ? input.existingClientId
      : newClientRef.id;

  const cashMonth = getLimaMonthString();
  try {
    return await runTransaction(db, async (tx) => {
      // ALL READS FIRST
      await assertMonthOpenInTransaction(tx, cashMonth);
      const resumenSnap = await readResumenSnapInTransaction(tx, cashMonth);

      let existingClientSnap = null;
      if (input.clientMode === 'EXISTING') {
        if (!input.existingClientId) {
          throw new Error('Debe seleccionar un cliente existente.');
        }
        existingClientSnap = await tx.get(doc(db, 'clients', input.existingClientId));
        if (!existingClientSnap.exists()) {
          throw new Error('El cliente seleccionado no existe en la base de datos.');
        }
      }

      if (input.supplyCodeMode === 'MANUAL') {
        const manualSnap = await tx.get(doc(db, 'suppliesInfo', manualCodeUpper));
        if (manualSnap.exists()) {
          throw new Error(`El código de suministro ${manualCodeUpper} ya se encuentra en uso.`);
        }
      }

      // 1. Allocate counters (writes counter docs)
      const vsCounter = await allocateCounterInTransaction(tx, 'VS');
      const codigoSuministro =
        input.supplyCodeMode === 'AUTO'
          ? (await allocateCounterInTransaction(tx, 'S')).formattedCode
          : manualCodeUpper;

      const supplyRef = doc(db, 'suppliesInfo', codigoSuministro);

      let resolvedClienteNombre = clienteDisplay;
      let resolvedDni = cleanDni;

      if (input.clientMode === 'EXISTING' && existingClientSnap) {
        const clientRef = doc(db, 'clients', existingClientSnap.id);
        const existingData = existingClientSnap.data() as ClientInput;
        resolvedClienteNombre = getClientDisplayName(existingData);
        resolvedDni = existingData.dniRuc;

        // Upgrade client tipo to SOCIO if new supply is SOCIO, without duplicating supplies array
        const updatedTipo =
          input.tipoServicio === 'SOCIO' ? 'SOCIO' : existingData.tipo;
        tx.update(clientRef, {
          tipo: updatedTipo,
          estado: existingData.estado === 'INACTIVO' ? 'ACTIVO' : existingData.estado,
        });
      } else {
        const parsedClient = ClientSchema.parse({
          tipoPersona: input.tipoPersona,
          ...(input.tipoPersona === 'PERSONA'
            ? { nombres: preparedNombres, apellidos: preparedApellidos }
            : { razonSocial: preparedRazonSocial }),
          dniRuc: cleanDni,
          telefono: input.telefono.trim(),
          correo: (input.correo || '').trim(),
          direccion: input.direccionCliente,
          tipo: input.tipoServicio,
          estado: 'ACTIVO',
          consentimientoDatos: input.consentimientoDatos,
          fechaRegistro: nowLima,
          createdByUid: actor.uid,
        });
        tx.set(newClientRef, parsedClient);
      }

      // 2. Medidor (solo si se ingresó número de medidor)
      if (hasMeter && newMeterRef) {
        const parsedMeter = MedidorSchema.parse({
          numero: cleanMeterNumber,
          marca: cleanMeterMarca,
          fase: input.faseSuministro,
          fechaInstalacion: todayLima,
          estado: 'ACTIVO',
          lecturaInicial: Number(input.medidorLecturaInicial ?? 0),
          lecturaMaxima: input.medidorLecturaMaxima ?? null,
          codigoSuministroActual: codigoSuministro,
          historialCambios: [],
          createdByUid: actor.uid,
        });
        tx.set(newMeterRef, parsedMeter);
      }

      // 3. SupplyInfo
      const supplyAddress = input.useClientAddressForSupply
        ? input.direccionCliente
        : input.direccionSuministro;

      const parsedSupply = SupplyInfoSchema.parse({
        codigoSuministro,
        titularActualId: targetClientId,
        faseSuministro: input.faseSuministro,
        isSocio: input.tipoServicio === 'SOCIO',
        ...(input.tipoServicio === 'SOCIO' ? { fechaSocio: todayLima } : {}),
        direccionPropia: supplyAddress,
        medidorActualId: hasMeter && newMeterRef ? newMeterRef.id : null,
        estado: 'ACTIVO',
        fechaCreacion: nowLima,
        actualizadoEn: nowLima,
        createdByUid: actor.uid,
      });
      tx.set(supplyRef, parsedSupply);

      // 4. Initial Titular History Entry
      const titularRef = doc(collection(db, 'suppliesInfo', codigoSuministro, 'titulares'));
      const parsedTitular = SupplyTitularHistorySchema.parse({
        clientId: targetClientId,
        nombreTitular: resolvedClienteNombre,
        dniRuc: resolvedDni,
        fechaInicio: nowLima,
        fechaFin: null,
        motivoCambio: 'Alta por Venta de Nuevo Servicio',
        comprobanteTransferencia: vsCounter.formattedCode,
        registradoPorUid: actor.uid,
      });
      tx.set(titularRef, parsedTitular);

      // 5. Financial Transaction (VENTA_SERVICIO)
      const obsSuffix = input.observaciones?.trim() ? ` — ${input.observaciones.trim()}` : '';
      const parsedTx = TransactionSchema.parse({
        tipo: 'INGRESO',
        categoria: 'VENTA_SERVICIO',
        monto: Number(input.montoInstalacion),
        fecha: nowLima,
        mes: cashMonth,
        descripcion: `Venta nuevo servicio (${input.tipoServicio} / ${input.faseSuministro}) suministro ${codigoSuministro}${obsSuffix}`.slice(
          0,
          300
        ),
        destinatario: resolvedClienteNombre,
        clientId: targetClientId,
        codigoSuministro,
        comprobante: vsCounter.formattedCode,
        metodoPago: input.metodoPago,
        conciliado: false,
        estado: 'VIGENTE',
        createdByUid: actor.uid,
      });
      tx.set(newTxRef, parsedTx);

      writeResumenDeltaInTransaction(tx, {
        mes: cashMonth,
        existingSnap: resumenSnap,
        ingresoDelta: Number(input.montoInstalacion),
        categoria: 'VENTA_SERVICIO',
        actorUid: actor.uid,
      });

      // 6. Audit Log (valid 2-segment path + matching SHA-256 payload)
      const auditPayload = await prepareAuditLogPayload(
        {
          uid: actor.uid,
          rol: actor.role,
          usuarioEmail: actor.email,
          accion: 'CREAR',
          modulo: 'SUMINISTROS',
          documentoAfectado: `suppliesInfo/${codigoSuministro}`,
          valoresAntes: null,
          valoresDespues: {
            clientId: targetClientId,
            cliente: resolvedClienteNombre,
            dniRuc: resolvedDni,
            codigoSuministro,
            comprobante: vsCounter.formattedCode,
            tipoServicio: input.tipoServicio,
            faseSuministro: input.faseSuministro,
            medidorNumero: hasMeter ? cleanMeterNumber : null,
            montoInstalacion: input.montoInstalacion,
          },
        },
        prevAuditHash
      );
      writePreparedAuditInTransaction(tx, auditPayload);

      return {
        clientId: targetClientId,
        codigoSuministro,
        medidorId: hasMeter && newMeterRef ? newMeterRef.id : null,
        comprobante: vsCounter.formattedCode,
        transactionId: newTxRef.id,
        fechaLima: nowLima,
        clienteNombre: resolvedClienteNombre,
      };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Ya existe') ||
        error.message.includes('ya se encuentra') ||
        error.message.includes('CERRADO') ||
        error.message.includes('no existe') ||
        error.message.includes('seleccionar'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'suppliesInfo');
  }
}

/**
 * Update Client & optionally Supply Address/Phase
 */
export async function updateClientAndSupply(params: {
  clientId: string;
  clientPatch: Partial<ClientInput>;
  codigoSuministro?: string;
  supplyPatch?: {
    faseSuministro?: 'MONOFASICO' | 'TRIFASICO';
    direccionPropia?: ClientInput['direccion'];
    estado?: 'ACTIVO' | 'INACTIVO' | 'PRE_CORTE' | 'CORTADO';
  };
  actor: ActorInfo;
}): Promise<void> {
  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'CLIENTES',
      documentoAfectado: `clients/${params.clientId}${params.codigoSuministro ? ` (${params.codigoSuministro})` : ''}`,
      valoresAntes: null,
      valoresDespues: {
        ...params.clientPatch,
        ...(params.supplyPatch || {}),
      } as Record<string, unknown>,
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const clientRef = doc(db, 'clients', params.clientId);
      const clientSnap = await tx.get(clientRef);
      if (!clientSnap.exists()) {
        throw new Error('Cliente no encontrado.');
      }
      const existingClient = clientSnap.data() as ClientInput;
      const mergedClient = ClientSchema.parse({
        ...existingClient,
        ...params.clientPatch,
        createdByUid: existingClient.createdByUid,
        fechaRegistro: existingClient.fechaRegistro,
      });

      if (params.codigoSuministro && params.supplyPatch) {
        const supplyRef = doc(db, 'suppliesInfo', params.codigoSuministro);
        const supplySnap = await tx.get(supplyRef);
        if (supplySnap.exists()) {
          const existingSupply = supplySnap.data() as SupplyInfoInput;
          const mergedSupply = SupplyInfoSchema.parse({
            ...existingSupply,
            ...params.supplyPatch,
            actualizadoEn: nowLima,
          });
          tx.set(supplyRef, mergedSupply);
        }
      }

      tx.set(clientRef, mergedClient);
      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('no encontrado')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `clients/${params.clientId}`);
  }
}

/**
 * Reactivate cut supply (requires zero debt; charges costoReconexion atomically)
 */
export async function reactivateCutSupply(params: {
  codigoSuministro: string;
  clientId: string;
  costoReconexion: number;
  metodoPago: 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA';
  observacion?: string;
  actor: ActorInfo;
}): Promise<{ comprobante?: string }> {
  const debt = await checkPendingDebt({
    codigoSuministro: params.codigoSuministro,
    clientId: params.clientId,
  });

  if (debt.totalDebt > 0) {
    throw new Error(
      `Reactivación bloqueada: el suministro ${params.codigoSuministro} mantiene deuda pendiente de S/ ${debt.totalDebt.toFixed(2)} (${debt.pendingConsumptionsCount} recibo(s), ${debt.pendingFinesCount} multa(s)).`
    );
  }

  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'SUMINISTROS',
      documentoAfectado: `suppliesInfo/${params.codigoSuministro}`,
      valoresAntes: { estado: 'CORTADO' },
      valoresDespues: {
        estado: 'ACTIVO',
        costoReconexion: params.costoReconexion,
        metodoPago: params.metodoPago,
      },
    },
    prevHash
  );

  const cashMonth = getLimaMonthString();
  try {
    return await runTransaction(db, async (tx) => {
      const supplyRef = doc(db, 'suppliesInfo', params.codigoSuministro);
      const clientRef = doc(db, 'clients', params.clientId);
      if (params.costoReconexion > 0) {
        await assertMonthOpenInTransaction(tx, cashMonth);
      }
      const [supplySnap, clientSnap, resumenSnap] = await Promise.all([
        tx.get(supplyRef),
        tx.get(clientRef),
        readResumenSnapInTransaction(tx, cashMonth),
      ]);

      if (!supplySnap.exists() || !clientSnap.exists()) {
        throw new Error('Suministro o cliente no encontrado.');
      }

      const clientData = clientSnap.data() as ClientInput;
      let comprobante: string | undefined;

      if (params.costoReconexion > 0) {
        const counter = await allocateCounterInTransaction(tx, 'TR');
        comprobante = counter.formattedCode;
        const txRef = doc(collection(db, 'transactions'));
        const parsedTx = TransactionSchema.parse({
          tipo: 'INGRESO',
          categoria: 'RECONEXION',
          monto: Number(params.costoReconexion),
          fecha: nowLima,
          mes: cashMonth,
          descripcion: `Reconexión de suministro cortado ${params.codigoSuministro}${params.observacion ? ` — ${params.observacion}` : ''}`.slice(0, 300),
          destinatario: getClientDisplayName(clientData),
          clientId: params.clientId,
          codigoSuministro: params.codigoSuministro,
          comprobante,
          metodoPago: params.metodoPago,
          conciliado: false,
          estado: 'VIGENTE',
          createdByUid: params.actor.uid,
        });
        tx.set(txRef, parsedTx);

        writeResumenDeltaInTransaction(tx, {
          mes: cashMonth,
          existingSnap: resumenSnap,
          ingresoDelta: Number(params.costoReconexion),
          categoria: 'RECONEXION',
          actorUid: params.actor.uid,
        });
      }

      tx.update(supplyRef, {
        estado: 'ACTIVO',
        actualizadoEn: nowLima,
      });
      tx.update(clientRef, {
        estado: 'ACTIVO',
      });

      writePreparedAuditInTransaction(tx, auditPayload);
      return { comprobante };
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('bloqueada') || error.message.includes('CERRADO'))) throw error;
    handleFirestoreError(error, OperationType.WRITE, `suppliesInfo/${params.codigoSuministro}`);
  }
}

/**
 * Convert Supply & Client to SOCIO
 */
export async function convertSupplyToSocio(params: {
  codigoSuministro: string;
  clientId: string;
  actor: ActorInfo;
}): Promise<void> {
  const nowLima = getLimaIsoTimestamp();
  const todayLima = getLimaDateString();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'SUMINISTROS',
      documentoAfectado: `suppliesInfo/${params.codigoSuministro}`,
      valoresAntes: { isSocio: false, tipo: 'USUARIO' },
      valoresDespues: { isSocio: true, tipo: 'SOCIO', fechaSocio: todayLima },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const supplyRef = doc(db, 'suppliesInfo', params.codigoSuministro);
      const clientRef = doc(db, 'clients', params.clientId);
      const [supplySnap, clientSnap] = await Promise.all([
        tx.get(supplyRef),
        tx.get(clientRef),
      ]);
      if (!supplySnap.exists() || !clientSnap.exists()) {
        throw new Error('Suministro o cliente no encontrado.');
      }

      tx.update(supplyRef, {
        isSocio: true,
        fechaSocio: todayLima,
        actualizadoEn: nowLima,
      });
      tx.update(clientRef, {
        tipo: 'SOCIO',
      });
      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `suppliesInfo/${params.codigoSuministro}`);
  }
}

/**
 * Transfer supply ownership (blocked if pending debt exists; preserves /titulares history; old consumptions keep original clientId)
 */
export interface TransferSupplyPayload {
  codigoSuministro: string;
  currentClientId: string;
  targetMode: 'EXISTING' | 'NEW';
  existingTargetClientId?: string;
  newClient?: {
    tipoPersona: 'PERSONA' | 'EMPRESA';
    nombres?: string;
    apellidoPaterno?: string;
    apellidoMaterno?: string;
    razonSocial?: string;
    dniRuc: string;
    telefono: string;
    correo?: string;
    direccion: ClientInput['direccion'];
    consentimientoDatos: boolean;
  };
  motivoCambio: string;
  montoTransferencia: number;
  metodoPago: 'EFECTIVO' | 'TRANSFERENCIA' | 'TARJETA';
}

export async function transferSupplyTransaction(
  input: TransferSupplyPayload,
  actor: ActorInfo
): Promise<{ newClientId: string; comprobante?: string }> {
  const debt = await checkPendingDebt({
    codigoSuministro: input.codigoSuministro,
    clientId: input.currentClientId,
  });

  if (debt.totalDebt > 0) {
    throw new Error(
      `Transferencia bloqueada: existe una deuda pendiente de S/ ${debt.totalDebt.toFixed(2)} (${debt.pendingConsumptionsCount} recibo(s) de consumo y ${debt.pendingFinesCount} multa(s)). Debe cancelar toda deuda antes de transferir el suministro.`
    );
  }

  if (input.targetMode === 'EXISTING') {
    if (!input.existingTargetClientId) {
      throw new Error('Seleccione el nuevo titular para la transferencia.');
    }
    if (input.existingTargetClientId === input.currentClientId) {
      throw new Error('El nuevo titular debe ser distinto al titular actual.');
    }
  } else if (input.newClient) {
    const cleanDni = input.newClient.dniRuc.trim();
    const dniSnap = await getDocs(
      query(collection(db, 'clients'), where('dniRuc', '==', cleanDni), limit(1))
    );
    if (!dniSnap.empty) {
      throw new Error(
        `Ya existe un cliente registrado con el DNI/RUC ${cleanDni}. Selecciónelo en "Titular existente".`
      );
    }
  }

  // Find active titular entry in subcollection to close its fechaFin
  const titularesSnap = await getDocs(
    query(collection(db, 'suppliesInfo', input.codigoSuministro, 'titulares'))
  );
  const activeTitularDocs = titularesSnap.docs.filter((d) => !d.data().fechaFin);

  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const newClientRef = doc(collection(db, 'clients'));
  const targetClientId =
    input.targetMode === 'EXISTING' && input.existingTargetClientId
      ? input.existingTargetClientId
      : newClientRef.id;

  const auditPayload = await prepareAuditLogPayload(
    {
      uid: actor.uid,
      rol: actor.role,
      usuarioEmail: actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'SUMINISTROS',
      documentoAfectado: `suppliesInfo/${input.codigoSuministro}`,
      valoresAntes: { titularActualId: input.currentClientId },
      valoresDespues: {
        titularActualId: targetClientId,
        motivoCambio: input.motivoCambio,
        montoTransferencia: input.montoTransferencia,
      },
    },
    prevHash
  );

  const cashMonth = getLimaMonthString();
  try {
    return await runTransaction(db, async (tx) => {
      const supplyRef = doc(db, 'suppliesInfo', input.codigoSuministro);
      if (input.montoTransferencia > 0) {
        await assertMonthOpenInTransaction(tx, cashMonth);
      }
      const [supplySnap, resumenSnap, existingTargetSnap] = await Promise.all([
        tx.get(supplyRef),
        readResumenSnapInTransaction(tx, cashMonth),
        input.targetMode === 'EXISTING'
          ? tx.get(doc(db, 'clients', targetClientId))
          : Promise.resolve(null),
      ]);
      if (!supplySnap.exists()) {
        throw new Error('El suministro no existe.');
      }
      const supplyData = supplySnap.data() as SupplyInfoInput;

      let targetName = '';
      let targetDni = '';

      if (input.targetMode === 'EXISTING') {
        const targetRef = doc(db, 'clients', targetClientId);
        if (!existingTargetSnap || !existingTargetSnap.exists()) {
          throw new Error('El cliente destino no existe.');
        }
        const targetData = existingTargetSnap.data() as ClientInput;
        targetName = getClientDisplayName(targetData);
        targetDni = targetData.dniRuc;
        if (supplyData.isSocio && targetData.tipo !== 'SOCIO') {
          tx.update(targetRef, { tipo: 'SOCIO' });
        }
      } else if (input.newClient) {
        const nc = input.newClient;
        const nombres =
          nc.tipoPersona === 'PERSONA' ? normalizarNombreApellido(nc.nombres) : undefined;
        const apellidos =
          nc.tipoPersona === 'PERSONA'
            ? normalizarNombreApellido(`${nc.apellidoPaterno || ''} ${nc.apellidoMaterno || ''}`)
            : undefined;
        const razonSocial =
          nc.tipoPersona === 'EMPRESA' ? (nc.razonSocial || '').trim().toUpperCase() : undefined;

        const parsedNew = ClientSchema.parse({
          tipoPersona: nc.tipoPersona,
          ...(nc.tipoPersona === 'PERSONA' ? { nombres, apellidos } : { razonSocial }),
          dniRuc: nc.dniRuc.trim(),
          telefono: nc.telefono.trim(),
          correo: (nc.correo || '').trim(),
          direccion: nc.direccion,
          tipo: supplyData.isSocio ? 'SOCIO' : 'USUARIO',
          estado: 'ACTIVO',
          consentimientoDatos: nc.consentimientoDatos,
          fechaRegistro: nowLima,
          createdByUid: actor.uid,
        });
        tx.set(newClientRef, parsedNew);
        targetName = getClientDisplayName(parsedNew);
        targetDni = parsedNew.dniRuc;
      }

      let comprobante: string | undefined;
      if (input.montoTransferencia > 0) {
        const counter = await allocateCounterInTransaction(tx, 'TR');
        comprobante = counter.formattedCode;
        const txRef = doc(collection(db, 'transactions'));
        const parsedTx = TransactionSchema.parse({
          tipo: 'INGRESO',
          categoria: 'TRANSFERENCIA',
          monto: Number(input.montoTransferencia),
          fecha: nowLima,
          mes: cashMonth,
          descripcion: `Transferencia de titularidad suministro ${input.codigoSuministro} a ${targetName}`.slice(
            0,
            300
          ),
          destinatario: targetName,
          clientId: targetClientId,
          codigoSuministro: input.codigoSuministro,
          comprobante,
          metodoPago: input.metodoPago,
          conciliado: false,
          estado: 'VIGENTE',
          createdByUid: actor.uid,
        });
        tx.set(txRef, parsedTx);

        writeResumenDeltaInTransaction(tx, {
          mes: cashMonth,
          existingSnap: resumenSnap,
          ingresoDelta: Number(input.montoTransferencia),
          categoria: 'TRANSFERENCIA',
          actorUid: actor.uid,
        });
      }

      // Close previous active titular entries
      for (const tDoc of activeTitularDocs) {
        tx.update(doc(db, 'suppliesInfo', input.codigoSuministro, 'titulares', tDoc.id), {
          fechaFin: nowLima,
        });
      }

      // Append new titular history entry
      const newTitularRef = doc(collection(db, 'suppliesInfo', input.codigoSuministro, 'titulares'));
      const parsedTitular = SupplyTitularHistorySchema.parse({
        clientId: targetClientId,
        nombreTitular: targetName,
        dniRuc: targetDni,
        fechaInicio: nowLima,
        fechaFin: null,
        motivoCambio: input.motivoCambio.trim(),
        ...(comprobante ? { comprobanteTransferencia: comprobante } : {}),
        registradoPorUid: actor.uid,
      });
      tx.set(newTitularRef, parsedTitular);

      // Update suppliesInfo source of truth (historical consumptions retain their original clientId)
      tx.update(supplyRef, {
        titularActualId: targetClientId,
        actualizadoEn: nowLima,
      });

      writePreparedAuditInTransaction(tx, auditPayload);
      return { newClientId: targetClientId, comprobante };
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('bloqueada') || error.message.includes('Ya existe'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `suppliesInfo/${input.codigoSuministro}`);
  }
}

/**
 * Meter Replacement (records final reading of previous meter and initial reading of new meter)
 */
export async function replaceMeterTransaction(params: {
  codigoSuministro: string;
  oldMedidorId?: string | null;
  lecturaCierreAnterior?: number;
  motivoCambio?: string;
  nuevoNumero: string;
  nuevaMarca: string;
  nuevaFase: 'MONOFASICO' | 'TRIFASICO';
  lecturaInicialNuevo: number;
  lecturaMaximaNuevo?: number | null;
  actor: ActorInfo;
}): Promise<{ newMedidorId: string }> {
  const cleanNum = params.nuevoNumero.trim().toUpperCase();
  if (cleanNum.length < 3 || cleanNum.length > 40) {
    throw new Error('El número de medidor debe tener entre 3 y 40 caracteres.');
  }
  if (
    params.lecturaMaximaNuevo != null &&
    (Number.isNaN(params.lecturaMaximaNuevo) || params.lecturaMaximaNuevo <= 0)
  ) {
    throw new Error('La lectura máxima del nuevo medidor debe ser mayor a 0.');
  }
  const existingMeterSnap = await getDocs(
    query(collection(db, 'medidores'), where('numero', '==', cleanNum), limit(1))
  );
  if (!existingMeterSnap.empty) {
    throw new Error(`El número de medidor ${cleanNum} ya se encuentra registrado en el sistema.`);
  }

  const hasOldMeter = Boolean(params.oldMedidorId);
  const cleanMotivo =
    (params.motivoCambio || '').trim() ||
    (hasOldMeter ? 'Cambio de medidor' : 'Asignación inicial de medidor');
  const nowLima = getLimaIsoTimestamp();
  const todayLima = getLimaDateString();
  const newMeterRef = doc(collection(db, 'medidores'));
  const prevHash = await getLatestAuditHash();

  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'MEDIDORES',
      documentoAfectado: `suppliesInfo/${params.codigoSuministro}`,
      valoresAntes: {
        oldMedidorId: params.oldMedidorId || null,
        ...(hasOldMeter ? { lecturaCierreAnterior: params.lecturaCierreAnterior ?? 0 } : {}),
      },
      valoresDespues: {
        newMedidorId: newMeterRef.id,
        nuevoNumero: cleanNum,
        lecturaInicialNuevo: params.lecturaInicialNuevo,
        lecturaMaximaNuevo: params.lecturaMaximaNuevo ?? null,
        motivoCambio: cleanMotivo,
      },
    },
    prevHash
  );

  try {
    return await runTransaction(db, async (tx) => {
      const supplyRef = doc(db, 'suppliesInfo', params.codigoSuministro);
      const supplySnap = await tx.get(supplyRef);
      if (!supplySnap.exists()) {
        throw new Error('Suministro no encontrado.');
      }

      if (params.oldMedidorId) {
        const oldMeterRef = doc(db, 'medidores', params.oldMedidorId);
        const oldMeterSnap = await tx.get(oldMeterRef);
        if (oldMeterSnap.exists()) {
          const oldData = oldMeterSnap.data() as MedidorInput;
          const nextHistory = [
            ...(oldData.historialCambios || []),
            {
              fecha: nowLima,
              codigoSuministro: params.codigoSuministro,
              motivo: cleanMotivo,
              lecturaCierre: Number(params.lecturaCierreAnterior ?? 0),
              registradoPorUid: params.actor.uid,
            },
          ].slice(-50);

          tx.update(oldMeterRef, {
            estado: 'RETIRADO',
            codigoSuministroActual: null,
            historialCambios: nextHistory,
          });
        }
      }

      const parsedNewMeter = MedidorSchema.parse({
        numero: cleanNum,
        marca: params.nuevaMarca.trim(),
        fase: params.nuevaFase,
        fechaInstalacion: todayLima,
        estado: 'ACTIVO',
        lecturaInicial: Number(params.lecturaInicialNuevo),
        lecturaMaxima: params.lecturaMaximaNuevo ?? null,
        codigoSuministroActual: params.codigoSuministro,
        historialCambios: [],
        createdByUid: params.actor.uid,
      });
      tx.set(newMeterRef, parsedNewMeter);

      tx.update(supplyRef, {
        medidorActualId: newMeterRef.id,
        faseSuministro: params.nuevaFase,
        actualizadoEn: nowLima,
      });

      writePreparedAuditInTransaction(tx, auditPayload);
      return { newMedidorId: newMeterRef.id };
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('ya se encuentra')) throw error;
    handleFirestoreError(error, OperationType.WRITE, `medidores/${newMeterRef.id}`);
  }
}

/**
 * Excel Bulk Import (<= 2000 rows, <= 5 MB, preview validation, batched atomic chunks)
 */
export interface ParsedImportClientRow {
  rowNumber: number;
  tipoPersona: 'PERSONA' | 'EMPRESA';
  nombres?: string;
  apellidos?: string;
  razonSocial?: string;
  dniRuc: string;
  telefono: string;
  correo: string;
  tipo: 'SOCIO' | 'USUARIO';
  estado: 'ACTIVO' | 'INACTIVO' | 'CORTADO';
  codigoSuministro: string;
  faseSuministro: 'MONOFASICO' | 'TRIFASICO';
  medidorNumero?: string | null;
  medidorMarca?: string | null;
  lecturaInicial: number;
  lecturaMaxima: number | null;
  tipoVia: string;
  nombreVia: string;
  numeroDireccion: string;
  sector: string;
  referenciaDireccion: string;
}

export interface ClientImportRowValidation {
  rowNumber: number;
  identifier: string;
  supply: string;
  valid: boolean;
  error?: string;
  parsed?: ParsedImportClientRow;
}

function normalizeImportHeader(header: string): string {
  return header
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function validateClientImportRows(params: {
  rawRows: Record<string, unknown>[];
  existingDnis: Set<string>;
  existingSupplies: Set<string>;
  existingMeters: Set<string>;
}): ClientImportRowValidation[] {
  const seenDnis = new Set<string>();
  const seenSupplies = new Set<string>();
  const seenMeters = new Set<string>();

  return params.rawRows.map((raw, idx) => {
    const rowNumber = idx + 2; // Excel row index (header = 1)
    const normalizedEntries = Object.entries(raw).map(([k, v]) => [
      normalizeImportHeader(k),
      v,
    ] as const);

    const getCol = (...names: string[]): string => {
      for (const n of names) {
        const target = normalizeImportHeader(n);
        const found = normalizedEntries.find(([k]) => k === target);
        if (found && found[1] !== undefined && found[1] !== null) {
          return String(found[1]).trim();
        }
      }
      return '';
    };

    const tipoPersonaRaw = (getCol('tipoPersona', 'tipo_persona') || 'PERSONA').toUpperCase();
    const tipoPersona = tipoPersonaRaw === 'EMPRESA' ? 'EMPRESA' : 'PERSONA';
    const nombres = normalizarNombreApellido(getCol('nombres'));
    const apellidos = normalizarNombreApellido(getCol('apellidos'));
    const razonSocial = getCol('razonSocial', 'razon_social').toUpperCase();
    const dniRuc = getCol('dniRuc', 'dni', 'ruc');
    const telefono = getCol('telefono', 'celular') || '999999999';
    const correo = getCol('correo', 'email');
    const tipo = (getCol('tipo', 'categoria') || 'USUARIO').toUpperCase() === 'SOCIO' ? 'SOCIO' : 'USUARIO';
    const estadoRaw = (getCol('estado') || 'ACTIVO').toUpperCase();
    const estado = (['ACTIVO', 'INACTIVO', 'CORTADO'].includes(estadoRaw) ? estadoRaw : 'ACTIVO') as
      | 'ACTIVO'
      | 'INACTIVO'
      | 'CORTADO';
    const codigoSuministro = getCol('codigoSuministro', 'suministro', 'codigo').toUpperCase();
    const faseSuministro =
      getCol('faseSuministro', 'fase').toUpperCase() === 'TRIFASICO' ? 'TRIFASICO' : 'MONOFASICO';
    const medidorNumeroRaw = getCol(
      'medidorNumero',
      'medidor',
      'numeroMedidor',
      'Número de Medidor',
      'N° Medidor',
      'Nro Medidor'
    ).toUpperCase();
    const hasMeter = medidorNumeroRaw.length > 0;
    const medidorNumero = hasMeter ? medidorNumeroRaw : null;
    const medidorMarca = hasMeter
      ? getCol('medidorMarca', 'marcaMedidor', 'Marca Medidor', 'marca') || 'GENÉRICO'
      : null;
    const lecturaInicialRaw = getCol('lecturaInicial', 'lectura_inicial', 'Lectura Inicial');
    const lecturaInicial = hasMeter
      ? lecturaInicialRaw === ''
        ? 0
        : Number(lecturaInicialRaw)
      : 0;
    const lecturaMaximaRaw = getCol('lecturaMaxima', 'lectura_maxima', 'Lectura Máxima');
    const lecturaMaxima =
      hasMeter && lecturaMaximaRaw !== '' ? Number(lecturaMaximaRaw) : null;
    const tipoVia = getCol('tipoVia', 'tipo_via') || 'Jr.';
    const nombreVia = getCol('nombreVia', 'nombre_via', 'direccion') || 'Principal';
    const numeroDireccion = getCol('numeroDireccion', 'numero') || 'S/N';
    const sector = getCol('sector', 'zona') || 'Paccha Centro';
    const referenciaDireccion = getCol('referenciaDireccion', 'referencia');

    const identifier = tipoPersona === 'EMPRESA' ? razonSocial || dniRuc : `${nombres} ${apellidos}`.trim() || dniRuc;

    // Validate required fields & uniqueness
    if (!/^(\d{8}|\d{11})$/.test(dniRuc)) {
      return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: `DNI/RUC inválido (${dniRuc || 'vacío'}).` };
    }
    if (params.existingDnis.has(dniRuc) || seenDnis.has(dniRuc)) {
      return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: `DNI/RUC duplicado (${dniRuc}).` };
    }
    if (!SUPPLY_CODE_REGEX.test(codigoSuministro)) {
      return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: `Código de suministro inválido (${codigoSuministro || 'vacío'}).` };
    }
    if (params.existingSupplies.has(codigoSuministro) || seenSupplies.has(codigoSuministro)) {
      return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: `Código de suministro duplicado (${codigoSuministro}).` };
    }
    if (hasMeter && medidorNumero) {
      if (medidorNumero.length < 3 || medidorNumero.length > 40) {
        return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: `Número de medidor inválido (${medidorNumero}). Debe tener entre 3 y 40 caracteres.` };
      }
      if (params.existingMeters.has(medidorNumero) || seenMeters.has(medidorNumero)) {
        return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: `Número de medidor duplicado (${medidorNumero}).` };
      }
      if (Number.isNaN(lecturaInicial) || lecturaInicial < 0) {
        return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: 'Lectura inicial (>= 0) inválida.' };
      }
      if (lecturaMaxima !== null && (Number.isNaN(lecturaMaxima) || lecturaMaxima <= 0)) {
        return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: 'Lectura máxima (> 0) inválida.' };
      }
    }
    if (tipoPersona === 'PERSONA' && (nombres.length < 2 || apellidos.length < 2)) {
      return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: 'Nombres y apellidos obligatorios para Persona Natural.' };
    }
    if (tipoPersona === 'EMPRESA' && razonSocial.length < 2) {
      return { rowNumber, identifier, supply: codigoSuministro, valid: false, error: 'Razón social obligatoria para Persona Jurídica.' };
    }

    seenDnis.add(dniRuc);
    seenSupplies.add(codigoSuministro);
    if (hasMeter && medidorNumero) {
      seenMeters.add(medidorNumero);
    }

    return {
      rowNumber,
      identifier,
      supply: codigoSuministro,
      valid: true,
      parsed: {
        rowNumber,
        tipoPersona,
        nombres,
        apellidos,
        razonSocial,
        dniRuc,
        telefono,
        correo,
        tipo,
        estado,
        codigoSuministro,
        faseSuministro,
        medidorNumero,
        medidorMarca,
        lecturaInicial,
        lecturaMaxima,
        tipoVia,
        nombreVia,
        numeroDireccion,
        sector,
        referenciaDireccion,
      },
    };
  });
}

export async function commitClientsExcelImport(
  validRows: ParsedImportClientRow[],
  actor: ActorInfo
): Promise<{
  successCount: number;
  failedRows: { row: number; identifier: string; supply: string; message: string }[];
}> {
  const nowLima = getLimaIsoTimestamp();
  const todayLima = getLimaDateString();
  const prevHash = await getLatestAuditHash();
  const failedRows: { row: number; identifier: string; supply: string; message: string }[] = [];
  let successCount = 0;

  // Up to 4 docs per row (client, optional medidor, supply, titular) => 90 rows <= 360 writes (< 500 Firestore batch cap)
  const CHUNK_SIZE = 90;

  for (let i = 0; i < validRows.length; i += CHUNK_SIZE) {
    const chunk = validRows.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const row of chunk) {
      const hasMeter = Boolean(row.medidorNumero && row.medidorNumero.trim().length >= 3);
      const clientRef = doc(collection(db, 'clients'));
      const meterRef = hasMeter ? doc(collection(db, 'medidores')) : null;
      const supplyRef = doc(db, 'suppliesInfo', row.codigoSuministro);
      const titularRef = doc(collection(db, 'suppliesInfo', row.codigoSuministro, 'titulares'));

      const direccion = {
        tipoVia: row.tipoVia,
        nombreVia: row.nombreVia,
        numeroDireccion: row.numeroDireccion,
        sector: row.sector,
        referenciaDireccion: row.referenciaDireccion,
      };

      const clientPayload = ClientSchema.parse({
        tipoPersona: row.tipoPersona,
        ...(row.tipoPersona === 'PERSONA'
          ? { nombres: row.nombres, apellidos: row.apellidos }
          : { razonSocial: row.razonSocial }),
        dniRuc: row.dniRuc,
        telefono: row.telefono,
        correo: row.correo,
        direccion,
        tipo: row.tipo,
        estado: row.estado,
        consentimientoDatos: true,
        fechaRegistro: nowLima,
        createdByUid: actor.uid,
      });

      if (hasMeter && meterRef && row.medidorNumero) {
        const meterPayload = MedidorSchema.parse({
          numero: row.medidorNumero,
          marca: row.medidorMarca || 'GENÉRICO',
          fase: row.faseSuministro,
          fechaInstalacion: todayLima,
          estado: row.estado === 'INACTIVO' ? 'INACTIVO' : 'ACTIVO',
          lecturaInicial: row.lecturaInicial,
          lecturaMaxima: row.lecturaMaxima ?? null,
          codigoSuministroActual: row.codigoSuministro,
          historialCambios: [],
          createdByUid: actor.uid,
        });
        batch.set(meterRef, meterPayload);
      }

      const supplyPayload = SupplyInfoSchema.parse({
        codigoSuministro: row.codigoSuministro,
        titularActualId: clientRef.id,
        faseSuministro: row.faseSuministro,
        isSocio: row.tipo === 'SOCIO',
        ...(row.tipo === 'SOCIO' ? { fechaSocio: todayLima } : {}),
        direccionPropia: direccion,
        medidorActualId: hasMeter && meterRef ? meterRef.id : null,
        estado: row.estado,
        fechaCreacion: nowLima,
        actualizadoEn: nowLima,
        createdByUid: actor.uid,
      });

      const titularPayload = SupplyTitularHistorySchema.parse({
        clientId: clientRef.id,
        nombreTitular:
          row.tipoPersona === 'EMPRESA'
            ? row.razonSocial || 'Empresa'
            : `${row.nombres || ''} ${row.apellidos || ''}`.trim(),
        dniRuc: row.dniRuc,
        fechaInicio: nowLima,
        fechaFin: null,
        motivoCambio: 'Importación Masiva Excel',
        registradoPorUid: actor.uid,
      });

      batch.set(clientRef, clientPayload);
      batch.set(supplyRef, supplyPayload);
      batch.set(titularRef, titularPayload);
    }

    if (i === 0 && chunk.length > 0) {
      const auditPayload = await prepareAuditLogPayload(
        {
          uid: actor.uid,
          rol: actor.role,
          usuarioEmail: actor.email,
          accion: 'CREAR',
          modulo: 'CLIENTES',
          documentoAfectado: `suppliesInfo/${chunk[0].codigoSuministro}`,
          valoresAntes: null,
          valoresDespues: {
            importacionMasiva: true,
            totalImportados: validRows.length,
          },
        },
        prevHash
      );
      writePreparedAuditInBatch(batch, auditPayload);
    }

    try {
      await batch.commit();
      successCount += chunk.length;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al confirmar lote en Firestore (rollback aplicado).';
      for (const row of chunk) {
        failedRows.push({
          row: row.rowNumber,
          identifier:
            row.tipoPersona === 'EMPRESA'
              ? row.razonSocial || row.dniRuc
              : `${row.nombres || ''} ${row.apellidos || ''}`.trim(),
          supply: row.codigoSuministro,
          message: msg,
        });
      }
    }
  }

  return { successCount, failedRows };
}

/**
 * Updates Ley N° 29733 data treatment consent for a client with full audit trail.
 */
export async function updateClientDataConsent(params: {
  client: ClientRecord;
  consentimientoDatos: boolean;
  actor: ActorInfo;
}): Promise<void> {
  const nowLima = getLimaIsoTimestamp();
  const prevHash = await getLatestAuditHash();
  const auditPayload = await prepareAuditLogPayload(
    {
      uid: params.actor.uid,
      rol: params.actor.role,
      usuarioEmail: params.actor.email,
      accion: 'ACTUALIZAR',
      modulo: 'CLIENTES',
      documentoAfectado: `clients/${params.client.id}`,
      valoresAntes: {
        consentimientoDatos: params.client.consentimientoDatos,
        consentimientoFecha: params.client.consentimientoFecha || null,
      },
      valoresDespues: {
        consentimientoDatos: params.consentimientoDatos,
        consentimientoFecha: nowLima,
      },
    },
    prevHash
  );

  try {
    await runTransaction(db, async (tx) => {
      const clientRef = doc(db, 'clients', params.client.id);
      const snap = await tx.get(clientRef);
      if (!snap.exists()) throw new Error('Cliente no encontrado.');
      tx.update(clientRef, {
        consentimientoDatos: params.consentimientoDatos,
        consentimientoFecha: nowLima,
      });
      writePreparedAuditInTransaction(tx, auditPayload);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${params.client.id}`);
  }
}

