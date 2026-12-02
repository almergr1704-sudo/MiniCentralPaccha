import { describe, expect, it } from 'vitest';
import {
  buildUnjustifiedAbsenceFines,
  calculateCommitteeExonerationDays,
  calculateKwhConsumption,
  calculateMonthlyConsumptionBilling,
  CommitteeEntity,
  ROLLOVER_MISSING_MAX_ERROR,
} from '../billing';
import {
  ConsumptionSchema,
  GlobalSettings,
  MedidorSchema,
  SupplyInfoSchema,
} from '../../schemas';

const BASE_SETTINGS: GlobalSettings = {
  costoSocio: 0.45,
  costoUsuario: 0.65,
  costoTrifasico: 15,
  consumoMinimo: 10,
  ventaNuevoServicio: 180,
  costoReconexion: 35,
  multaReunion: 25,
  diasGracia: 7,
  mesesParaCorte: 2,
  porcentajeMora: 5,
};

const SAMPLE_COMITES: CommitteeEntity[] = [
  {
    id: 'com-1',
    nombrePeriodo: 'Comité 2026',
    fechaInicio: '2026-01-01',
    fechaFin: '2026-12-31',
    activo: true,
    presidente: {
      clientId: 'c1',
      nombreCompleto: 'Juan Perez',
      supplyCodeExonerado: 'S-2026-0001',
    },
    secretario: {
      clientId: 'c2',
      nombreCompleto: 'Ana Diaz',
      supplyCodeExonerado: 'S-2026-0002',
    },
    tesorero: {
      clientId: 'c3',
      nombreCompleto: 'Luis Rojas',
    },
    fiscalizador: {
      clientId: 'c4',
      nombreCompleto: 'Maria Vega',
    },
    createdByUid: 'admin-1',
    createdAt: '2026-01-01T00:00:00',
  },
  {
    id: 'com-prorated',
    nombrePeriodo: 'Comité Transición Abril',
    fechaInicio: '2026-04-16',
    fechaFin: '2026-04-30',
    activo: true,
    presidente: {
      clientId: 'c5',
      nombreCompleto: 'Carlos Silva',
      supplyCodeExonerado: 'S-2026-0010',
    },
    secretario: { clientId: 'c6', nombreCompleto: 'Sec' },
    tesorero: { clientId: 'c7', nombreCompleto: 'Tes' },
    fiscalizador: { clientId: 'c8', nombreCompleto: 'Fis' },
    createdByUid: 'admin-1',
    createdAt: '2026-04-16T00:00:00',
  },
];

describe('calculateKwhConsumption', () => {
  it('computes standard positive meter difference', () => {
    const res = calculateKwhConsumption({
      lecturaAnterior: 1200,
      lecturaActual: 1285.5,
    });
    expect(res.kwh).toBe(85.5);
    expect(res.usedRollover).toBe(false);
  });

  it('computes rollover consumption using lecturaMaxima when meter resets to zero', () => {
    const res = calculateKwhConsumption({
      lecturaAnterior: 99950,
      lecturaActual: 25,
      reinicioMedidor: true,
      lecturaMaxima: 99999,
    });
    expect(res.kwh).toBe(74);
    expect(res.usedRollover).toBe(true);
    expect(res.error).toBeUndefined();
  });

  it('does NOT compute rollover and returns exact error when lecturaActual < lecturaAnterior and lecturaMaxima is null', () => {
    const res = calculateKwhConsumption({
      lecturaAnterior: 500,
      lecturaActual: 450,
      reinicioMedidor: false,
      lecturaMaxima: null,
    });
    expect(res.kwh).toBe(0);
    expect(res.usedRollover).toBe(false);
    expect(res.error).toBe(ROLLOVER_MISSING_MAX_ERROR);

    const resWithFlag = calculateKwhConsumption({
      lecturaAnterior: 500,
      lecturaActual: 25,
      reinicioMedidor: true,
      lecturaMaxima: null,
    });
    expect(resWithFlag.kwh).toBe(0);
    expect(resWithFlag.usedRollover).toBe(false);
    expect(resWithFlag.error).toBe(ROLLOVER_MISSING_MAX_ERROR);
  });

  it('returns 0 without rollover when lecturaActual < lecturaAnterior, lecturaMaxima exists, and reinicioMedidor is false', () => {
    const res = calculateKwhConsumption({
      lecturaAnterior: 500,
      lecturaActual: 450,
      reinicioMedidor: false,
      lecturaMaxima: 99999,
    });
    expect(res.kwh).toBe(0);
    expect(res.usedRollover).toBe(false);
    expect(res.error).toBeUndefined();
  });

  it('returns error when reinicioMedidor is true and lecturaMaxima < lecturaAnterior', () => {
    const res = calculateKwhConsumption({
      lecturaAnterior: 500,
      lecturaActual: 25,
      reinicioMedidor: true,
      lecturaMaxima: 400,
    });
    expect(res.kwh).toBe(0);
    expect(res.usedRollover).toBe(false);
    expect(res.error).toBeTruthy();
  });
});

describe('Optional meter and lecturaMaxima Zod schemas', () => {
  it('allows MedidorSchema with null or omitted lecturaMaxima and SupplyInfoSchema with null medidorActualId', () => {
    const medNull = MedidorSchema.parse({
      numero: 'MED-1001',
      marca: 'HEXING',
      fase: 'MONOFASICO',
      fechaInstalacion: '2026-04-01',
      estado: 'ACTIVO',
      lecturaInicial: 0,
      lecturaMaxima: null,
      createdByUid: 'uid_admin',
    });
    expect(medNull.lecturaMaxima).toBeNull();

    const supplyNull = SupplyInfoSchema.parse({
      codigoSuministro: 'SUM-0100',
      titularActualId: 'client_1',
      faseSuministro: 'MONOFASICO',
      isSocio: true,
      direccionPropia: {
        tipoVia: 'Jr.',
        nombreVia: 'Progreso',
        numeroDireccion: 'S/N',
        sector: 'Paccha Centro',
      },
      medidorActualId: null,
      estado: 'ACTIVO',
      fechaCreacion: '2026-04-01T10:00:00-05:00',
      actualizadoEn: '2026-04-01T10:00:00-05:00',
      createdByUid: 'uid_admin',
    });
    expect(supplyNull.medidorActualId).toBeNull();
  });

  it('rejects ConsumptionSchema rollover when lecturaMaximaUtilizada is null', () => {
    const parsed = ConsumptionSchema.safeParse({
      clientId: 'client_1',
      codigoSuministro: 'SUM-0100',
      mes: '2026-04',
      fechaLectura: '2026-04-15T10:00:00-05:00',
      lecturaAnterior: 500,
      lecturaActual: 20,
      reinicioMedidor: true,
      lecturaMaximaUtilizada: null,
      kwh: 0,
      montoCalculado: 10,
      saldo: 10,
      estadoPago: 'PENDIENTE',
      reciboNo: 'REC-2026-04-0001',
      createdByUid: 'uid_op',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('calculateMonthlyConsumptionBilling', () => {
  it('applies SOCIO tariff accurately for MONOFASICO supply above minimum', () => {
    const res = calculateMonthlyConsumptionBilling({
      kwh: 100,
      isSocio: true,
      faseSuministro: 'MONOFASICO',
      codigoSuministro: 'S-2026-0099',
      mes: '2026-04',
      settings: BASE_SETTINGS,
      comites: SAMPLE_COMITES,
    });
    expect(res.tarifaUnitaria).toBe(0.45);
    expect(res.cargoMinimoAplicado).toBe(false);
    expect(res.recargoTrifasico).toBe(0);
    expect(res.montoFinal).toBe(45);
  });

  it('applies USUARIO tariff and TRIFASICO surcharge', () => {
    const res = calculateMonthlyConsumptionBilling({
      kwh: 100,
      isSocio: false,
      faseSuministro: 'TRIFASICO',
      codigoSuministro: 'S-2026-0099',
      mes: '2026-04',
      settings: BASE_SETTINGS,
      comites: SAMPLE_COMITES,
    });
    expect(res.tarifaUnitaria).toBe(0.65);
    expect(res.cargoEnergia).toBe(65);
    expect(res.recargoTrifasico).toBe(15);
    expect(res.subtotalBruto).toBe(80);
    expect(res.montoFinal).toBe(80);
  });

  it('enforces consumoMinimo when energy charge is below threshold', () => {
    const res = calculateMonthlyConsumptionBilling({
      kwh: 5,
      isSocio: true,
      faseSuministro: 'MONOFASICO',
      codigoSuministro: 'S-2026-0099',
      mes: '2026-04',
      settings: BASE_SETTINGS,
      comites: SAMPLE_COMITES,
    });
    expect(res.cargoMinimoAplicado).toBe(true);
    expect(res.cargoEnergia).toBe(10);
    expect(res.montoFinal).toBe(10);
  });

  it('exonerates 100% of billing for a full-month committee member', () => {
    const res = calculateMonthlyConsumptionBilling({
      kwh: 120,
      isSocio: true,
      faseSuministro: 'TRIFASICO',
      codigoSuministro: 'S-2026-0001',
      mes: '2026-04',
      settings: BASE_SETTINGS,
      comites: SAMPLE_COMITES,
    });
    expect(res.exoneradoComite).toBe(true);
    expect(res.diasExonerados).toBe(30);
    expect(res.isProratedExoneration).toBe(false);
    expect(res.descuentoExoneracion).toBe(res.subtotalBruto);
    expect(res.montoFinal).toBe(0);
  });

  it('prorates committee exoneration for mid-month period transitions', () => {
    const proration = calculateCommitteeExonerationDays(SAMPLE_COMITES, 'S-2026-0010', '2026-04');
    expect(proration.totalDaysInMonth).toBe(30);
    expect(proration.exoneratedDays).toBe(15);
    expect(proration.isProrated).toBe(true);

    const billing = calculateMonthlyConsumptionBilling({
      kwh: 100,
      isSocio: true,
      faseSuministro: 'MONOFASICO',
      codigoSuministro: 'S-2026-0010',
      mes: '2026-04',
      settings: BASE_SETTINGS,
      comites: SAMPLE_COMITES,
    });
    expect(billing.subtotalBruto).toBe(45);
    expect(billing.descuentoExoneracion).toBe(22.5);
    expect(billing.montoFinal).toBe(22.5);
  });
});

describe('buildUnjustifiedAbsenceFines', () => {
  it('generates fines only for FALTA_INJUSTIFICADA and preserves idempotency', () => {
    const fines = buildUnjustifiedAbsenceFines({
      meetingId: 'mtg-1',
      meetingMotivo: 'Asamblea Mayo',
      asistencia: {
        c1: 'ASISTIO',
        c2: 'FALTA_JUSTIFICADA',
        c3: 'FALTA_INJUSTIFICADA',
        c4: 'FALTA_INJUSTIFICADA',
      },
      multaReunion: 30,
      existingFineClientIds: new Set(['c4']),
      getClientMeta: (id) => ({ name: `Cliente ${id}`, codigoSuministro: `S-${id}` }),
    });

    expect(fines).toHaveLength(1);
    expect(fines[0].clientId).toBe('c3');
    expect(fines[0].fineDocId).toBe('mtg-1_c3');
    expect(fines[0].monto).toBe(30);
    expect(fines[0].estadoPago).toBe('PENDIENTE');
  });
});
