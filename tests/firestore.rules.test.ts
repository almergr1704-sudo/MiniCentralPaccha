import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = 'demo-paccha-rules-test';
const RULES_PATH = resolve(process.cwd(), 'firestore.rules');
const HASH_ZERO = '0'.repeat(64);
const HASH_A = 'a'.repeat(64);

let testEnv: RulesTestEnvironment;

function makeBaseConsumption(overrides: Record<string, unknown> = {}) {
  return {
    clientId: 'client_1',
    codigoSuministro: 'S-2026-0001',
    mes: '2026-03',
    fechaLectura: '2026-03-15T10:00:00-05:00',
    lecturaAnterior: 100,
    lecturaActual: 150,
    kwh: 50,
    montoCalculado: 25,
    saldo: 0,
    estadoPago: 'PAGADO',
    reciboNo: 'REC-2026-03-0001',
    createdByUid: 'uid_admin',
    ...overrides,
  };
}

function makeBaseClient(overrides: Record<string, unknown> = {}) {
  return {
    tipoPersona: 'PERSONA',
    nombres: 'Juan',
    apellidos: 'Perez Quispe',
    dniRuc: '12345678',
    telefono: '987654321',
    direccion: {
      tipoVia: 'Jr.',
      nombreVia: 'Los Andes',
      numeroDireccion: '120',
      sector: 'Paccha Centro',
    },
    tipo: 'SOCIO',
    estado: 'ACTIVO',
    consentimientoDatos: true,
    fechaRegistro: '2026-03-01T08:00:00-05:00',
    createdByUid: 'uid_admin',
    ...overrides,
  };
}

let emulatorAvailable = false;

beforeAll(async () => {
  const emulatorHostEnv = process.env.FIRESTORE_EMULATOR_HOST;
  const [host, portStr] = emulatorHostEnv ? emulatorHostEnv.split(':') : ['127.0.0.1', '8080'];
  try {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync(RULES_PATH, 'utf8'),
        host: host || '127.0.0.1',
        port: Number(portStr) || 8080,
      },
    });
    emulatorAvailable = true;
  } catch {
    emulatorAvailable = false;
  }
});

beforeEach(async (context) => {
  if (!emulatorAvailable || !testEnv) {
    context.skip();
    return;
  }
  await testEnv.clearFirestore();
});

afterAll(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

describe('Firestore Security Rules — MiniHydro PACCHA', () => {
  it('1. Rechaza cambiar consumptions.estadoPago de PAGADO a PENDIENTE sin transacción de reversa atómica', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('consumptions').doc('cons_1').set(makeBaseConsumption());
    });

    const tesoreroDb = testEnv.authenticatedContext('uid_tesorero', { role: 'TESORERO' }).firestore();

    // Intento de ataque directo sin ultimaReversaTxId ni transacción de reversa
    await assertFails(
      tesoreroDb.collection('consumptions').doc('cons_1').update({
        estadoPago: 'PENDIENTE',
        saldo: 25,
      })
    );

    // Intento con ultimaReversaTxId apuntando a un documento inexistente (sin writeBatch)
    await assertFails(
      tesoreroDb.collection('consumptions').doc('cons_1').update({
        estadoPago: 'PENDIENTE',
        saldo: 25,
        ultimaReversaTxId: 'REV_tx_missing',
      })
    );

    // Caso válido: writeBatch atómico creando la reversa vinculada con el mismo consumptionId y monto
    const validBatch = tesoreroDb.batch();
    validBatch.set(tesoreroDb.collection('transactions').doc('REV_tx_1'), {
      tipo: 'EGRESO',
      categoria: 'CONSUMO',
      monto: 25,
      fecha: '2026-03-20T12:00:00-05:00',
      mes: '2026-03',
      descripcion: 'REVERSA de prueba',
      consumptionId: 'cons_1',
      comprobante: 'TR-2026-0002',
      metodoPago: 'EFECTIVO',
      conciliado: true,
      estado: 'VIGENTE',
      esReversa: true,
      transaccionOrigenId: 'tx_orig_1',
      motivoAnulacion: 'Error de digito',
      createdByUid: 'uid_tesorero',
    });
    validBatch.update(tesoreroDb.collection('consumptions').doc('cons_1'), {
      estadoPago: 'PENDIENTE',
      saldo: 25,
      ultimaReversaTxId: 'REV_tx_1',
    });
    await assertSucceeds(validBatch.commit());
  });

  it('2. Rechaza escribir en auditLogs suplantando otro uid, y rechaza CREAR sin documento existente en batch', async () => {
    const operatorDb = testEnv.authenticatedContext('uid_operator', { role: 'OPERATOR' }).firestore();

    // Suplantación de UID
    await assertFails(
      operatorDb.collection('auditLogs').doc('log_spoof').set({
        uid: 'uid_admin_victima',
        rol: 'OPERATOR',
        accion: 'LOGIN',
        modulo: 'AUTH',
        documentoAfectado: 'admins/uid_operator',
        valoresAntes: null,
        valoresDespues: { ok: true },
        fechaLima: '2026-03-20T10:00:00-05:00',
        previousHash: HASH_ZERO,
        hash: HASH_A,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // Acción CREAR apuntando a documento inexistente (viola affectedDocExistsAfter)
    await assertFails(
      operatorDb.collection('auditLogs').doc('log_orphan_create').set({
        uid: 'uid_operator',
        rol: 'OPERATOR',
        accion: 'CREAR',
        modulo: 'CONSUMOS',
        documentoAfectado: 'consumptions/no_existe',
        valoresAntes: null,
        valoresDespues: { kwh: 10 },
        fechaLima: '2026-03-20T10:00:00-05:00',
        previousHash: HASH_ZERO,
        hash: HASH_A,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // Registro válido con uid propio y timestamp del servidor
    await assertSucceeds(
      operatorDb.collection('auditLogs').doc('log_valid').set({
        uid: 'uid_operator',
        rol: 'OPERATOR',
        accion: 'LOGIN',
        modulo: 'AUTH',
        documentoAfectado: 'admins/uid_operator',
        valoresAntes: null,
        valoresDespues: { ok: true },
        fechaLima: '2026-03-20T10:00:00-05:00',
        previousHash: HASH_ZERO,
        hash: HASH_A,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
  });

  it('3. Bloquea a OPERATOR leer/escribir /resumenes y /transactions, pero le permite actualizar /kwhResumenes atómicamente', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.collection('resumenes').doc('2026-03').set({
        periodo: '2026-03',
        totalSocios: 10,
        totalUsuarios: 5,
        totalKwh: 500,
        totalRecaudado: 1200,
        totalEgresos: 300,
        facturadoMes: 1500,
        generadoPorUid: 'uid_admin',
        fechaGeneracion: '2026-03-15T10:00:00-05:00',
      });
      await db.collection('transactions').doc('tx_1').set({
        tipo: 'INGRESO',
        categoria: 'CONSUMO',
        monto: 100,
        fecha: '2026-03-15T10:00:00-05:00',
        mes: '2026-03',
        descripcion: 'Cobro prueba',
        comprobante: 'TR-2026-0001',
        metodoPago: 'EFECTIVO',
        conciliado: false,
        estado: 'VIGENTE',
        createdByUid: 'uid_tesorero',
      });
    });

    const operatorDb = testEnv.authenticatedContext('uid_operator', { role: 'OPERATOR' }).firestore();

    // OPERATOR no puede leer ni listar /resumenes
    await assertFails(operatorDb.collection('resumenes').doc('2026-03').get());
    await assertFails(operatorDb.collection('resumenes').get());

    // OPERATOR no puede leer ni listar /transactions
    await assertFails(operatorDb.collection('transactions').doc('tx_1').get());
    await assertFails(operatorDb.collection('transactions').get());

    // OPERATOR no puede escribir directamente en /resumenes
    await assertFails(
      operatorDb.collection('resumenes').doc('2026-04').set({
        periodo: '2026-04',
        totalSocios: 0,
        totalUsuarios: 0,
        totalKwh: 40,
        totalRecaudado: 0,
        totalEgresos: 0,
        generadoPorUid: 'uid_operator',
        fechaGeneracion: '2026-04-01T10:00:00-05:00',
      })
    );

    // OPERATOR sí puede crear lectura + actualizar /kwhResumenes/{YYYY-MM} en el mismo batch
    const opBatch = operatorDb.batch();
    opBatch.set(
      operatorDb.collection('consumptions').doc('cons_op_1'),
      makeBaseConsumption({
        mes: '2026-04',
        kwh: 42,
        montoCalculado: 21,
        saldo: 21,
        estadoPago: 'PENDIENTE',
        reciboNo: 'REC-2026-04-0001',
        createdByUid: 'uid_operator',
      })
    );
    opBatch.set(operatorDb.collection('kwhResumenes').doc('2026-04'), {
      periodo: '2026-04',
      totalKwh: 42,
      ultimaLecturaId: 'cons_op_1',
      generadoPorUid: 'uid_operator',
      fechaGeneracion: '2026-04-10T09:00:00-05:00',
    });
    await assertSucceeds(opBatch.commit());
  });

  it('4. Rechaza que FISCALIZADOR escriba en /clients (solo lectura) y restringe sus auditLogs', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('clients').doc('client_1').set(makeBaseClient());
    });

    const fiscDb = testEnv.authenticatedContext('uid_fisc', { role: 'FISCALIZADOR' }).firestore();

    // Lectura permitida
    await assertSucceeds(fiscDb.collection('clients').doc('client_1').get());

    // Escritura (create y update) denegada
    await assertFails(
      fiscDb.collection('clients').doc('client_2').set(makeBaseClient({ createdByUid: 'uid_fisc' }))
    );
    await assertFails(
      fiscDb.collection('clients').doc('client_1').update({ telefono: '999888777' })
    );

    // FISCALIZADOR no puede crear auditLogs con CREAR o ACTUALIZAR
    await assertFails(
      fiscDb.collection('auditLogs').doc('fisc_bad_log').set({
        uid: 'uid_fisc',
        rol: 'FISCALIZADOR',
        accion: 'ACTUALIZAR',
        modulo: 'CLIENTES',
        documentoAfectado: 'clients/client_1',
        valoresAntes: null,
        valoresDespues: { test: true },
        fechaLima: '2026-03-20T10:00:00-05:00',
        previousHash: HASH_ZERO,
        hash: HASH_A,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // FISCALIZADOR sí puede registrar VER_DATO_SENSIBLE
    await assertSucceeds(
      fiscDb.collection('auditLogs').doc('fisc_ok_log').set({
        uid: 'uid_fisc',
        rol: 'FISCALIZADOR',
        accion: 'VER_DATO_SENSIBLE',
        modulo: 'CLIENTES',
        documentoAfectado: 'clients/client_1',
        valoresAntes: null,
        valoresDespues: { campo: 'dniRuc' },
        fechaLima: '2026-03-20T10:00:00-05:00',
        previousHash: HASH_ZERO,
        hash: HASH_A,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
  });

  it('5. Bloquea crear, editar o anular movimientos en un mes CERRADO y bloquea reapertura por no-ADMIN', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.collection('cierres').doc('2026-02').set({
        mes: '2026-02',
        totalIngresos: 1000,
        totalEgresos: 200,
        saldoFinal: 800,
        morosidad: 50,
        cerradoPorUid: 'uid_admin',
        fechaCierre: '2026-03-01T18:00:00-05:00',
        estado: 'CERRADO',
      });
      await db.collection('transactions').doc('tx_feb').set({
        tipo: 'INGRESO',
        categoria: 'CONSUMO',
        monto: 100,
        fecha: '2026-02-15T10:00:00-05:00',
        mes: '2026-02',
        descripcion: 'Cobro febrero',
        comprobante: 'TR-2026-0001',
        metodoPago: 'EFECTIVO',
        conciliado: false,
        estado: 'VIGENTE',
        createdByUid: 'uid_tesorero',
      });
      await db.collection('fines').doc('fine_feb').set({
        clientId: 'client_1',
        monto: 30,
        saldo: 30,
        motivo: 'Inasistencia asamblea febrero',
        estadoPago: 'PENDIENTE',
        estadoApelacion: 'NINGUNA',
        fecha: '2026-02-10T10:00:00-05:00',
        createdByUid: 'uid_admin',
      });
    });

    const tesoreroDb = testEnv.authenticatedContext('uid_tesorero', { role: 'TESORERO' }).firestore();
    const adminDb = testEnv.authenticatedContext('uid_admin', { role: 'ADMIN' }).firestore();

    // No se puede crear transacción en el mes cerrado 2026-02
    await assertFails(
      tesoreroDb.collection('transactions').doc('tx_feb_new').set({
        tipo: 'INGRESO',
        categoria: 'OTROS',
        monto: 50,
        fecha: '2026-02-20T10:00:00-05:00',
        mes: '2026-02',
        descripcion: 'Intento en mes cerrado',
        comprobante: 'TR-2026-0099',
        metodoPago: 'EFECTIVO',
        conciliado: false,
        estado: 'VIGENTE',
        createdByUid: 'uid_tesorero',
      })
    );

    // No se puede editar ni conciliar transacción en el mes cerrado 2026-02
    await assertFails(
      adminDb.collection('transactions').doc('tx_feb').update({ conciliado: true })
    );

    // No se puede condonar una multa del mes cerrado 2026-02
    await assertFails(
      adminDb.collection('fines').doc('fine_feb').update({
        estadoPago: 'CONDONADA',
        saldo: 0,
        motivoCondonacion: 'Condonacion extemporanea',
      })
    );

    // TESORERO no puede reabrir un mes CERRADO
    await assertFails(
      tesoreroDb.collection('cierres').doc('2026-02').update({
        estado: 'ABIERTO',
        motivoReapertura: 'Intento sin permiso admin',
      })
    );

    // ADMIN sí puede reabrir un mes CERRADO indicando motivoReapertura (>= 5 chars)
    await assertSucceeds(
      adminDb.collection('cierres').doc('2026-02').update({
        estado: 'ABIERTO',
        reabiertoPorUid: 'uid_admin',
        fechaReapertura: '2026-03-05T09:00:00-05:00',
        motivoReapertura: 'Regularización de recibo pendiente autorizada',
      })
    );
  });

  it('6. Permite suppliesInfo sin medidor y medidores sin lecturaMaxima, pero exige lecturaMaximaUtilizada en rollover', async () => {
    const adminDb = testEnv.authenticatedContext('uid_admin', { role: 'ADMIN' }).firestore();
    const operatorDb = testEnv.authenticatedContext('uid_operator', { role: 'OPERATOR' }).firestore();

    // Suministro válido con medidorActualId: null
    await assertSucceeds(
      adminDb.collection('suppliesInfo').doc('SUM-0001').set({
        codigoSuministro: 'SUM-0001',
        titularActualId: 'client_1',
        faseSuministro: 'MONOFASICO',
        isSocio: true,
        direccionPropia: {
          tipoVia: 'Jr.',
          nombreVia: 'Los Andes',
          numeroDireccion: 'S/N',
          sector: 'Paccha Centro',
        },
        medidorActualId: null,
        estado: 'ACTIVO',
        fechaCreacion: '2026-04-01T10:00:00-05:00',
        actualizadoEn: '2026-04-01T10:00:00-05:00',
        createdByUid: 'uid_admin',
      })
    );

    // Medidor válido sin lecturaMaxima y con lecturaMaxima: null
    await assertSucceeds(
      adminDb.collection('medidores').doc('med_no_max').set({
        numero: 'MED-1001',
        marca: 'HEXING',
        fase: 'MONOFASICO',
        fechaInstalacion: '2026-04-01',
        estado: 'ACTIVO',
        lecturaInicial: 0,
        createdByUid: 'uid_admin',
      })
    );
    await assertSucceeds(
      adminDb.collection('medidores').doc('med_null_max').set({
        numero: 'MED-1002',
        marca: 'HEXING',
        fase: 'MONOFASICO',
        fechaInstalacion: '2026-04-01',
        estado: 'ACTIVO',
        lecturaInicial: 0,
        lecturaMaxima: null,
        createdByUid: 'uid_admin',
      })
    );

    // Medidor con lecturaMaxima <= 0 rechazado
    await assertFails(
      adminDb.collection('medidores').doc('med_bad_max').set({
        numero: 'MED-1003',
        marca: 'HEXING',
        fase: 'MONOFASICO',
        fechaInstalacion: '2026-04-01',
        estado: 'ACTIVO',
        lecturaInicial: 0,
        lecturaMaxima: 0,
        createdByUid: 'uid_admin',
      })
    );

    // Rollover con lecturaMaximaUtilizada: null debe fallar en rules
    await assertFails(
      operatorDb.collection('consumptions').doc('cons_rollover_null').set(
        makeBaseConsumption({
          mes: '2026-04',
          lecturaAnterior: 500,
          lecturaActual: 25,
          reinicioMedidor: true,
          lecturaMaximaUtilizada: null,
          kwh: 0,
          montoCalculado: 10,
          saldo: 10,
          estadoPago: 'PENDIENTE',
          reciboNo: 'REC-2026-04-0010',
          createdByUid: 'uid_operator',
        })
      )
    );

    // Rollover con lecturaMaximaUtilizada válida (>= lecturaAnterior) pasa
    await assertSucceeds(
      operatorDb.collection('consumptions').doc('cons_rollover_ok').set(
        makeBaseConsumption({
          mes: '2026-04',
          lecturaAnterior: 99950,
          lecturaActual: 25,
          reinicioMedidor: true,
          lecturaMaximaUtilizada: 99999,
          kwh: 74,
          montoCalculado: 37,
          saldo: 37,
          estadoPago: 'PENDIENTE',
          reciboNo: 'REC-2026-04-0011',
          createdByUid: 'uid_operator',
        })
      )
    );
  });

  it('7. Permite apellidoPaterno y apellidoMaterno en clients (<= 60 car.) y rechaza si superan 60 car.', async () => {
    const adminDb = testEnv.authenticatedContext('uid_admin', { role: 'ADMIN' }).firestore();

    // Cliente con apellidoPaterno y apellidoMaterno válidos
    await assertSucceeds(
      adminDb.collection('clients').doc('client_sep_surnames').set(
        makeBaseClient({
          apellidoPaterno: 'Perez',
          apellidoMaterno: 'Quispe',
          apellidos: 'Perez Quispe',
        })
      )
    );

    // Cliente con apellidoPaterno > 60 caracteres debe fallar
    await assertFails(
      adminDb.collection('clients').doc('client_long_surname').set(
        makeBaseClient({
          apellidoPaterno: 'A'.repeat(61),
          apellidoMaterno: 'Quispe',
        })
      )
    );
  });
});
