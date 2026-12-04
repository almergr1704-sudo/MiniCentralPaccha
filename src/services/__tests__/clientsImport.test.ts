import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/firebase', () => ({
  db: {},
  auth: { currentUser: null },
  storage: {},
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: vi.fn(),
}));

import { validateClientImportRows } from '../clientsService';

describe('validateClientImportRows — Reglas de negocio y columnas separadas', () => {
  it('accepts rows without medidorNumero and sets medidorNumero and lecturaMaxima to null', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          'Tipo Persona (NATURAL/JURIDICA)': 'NATURAL',
          nombres: 'María',
          apellidoPaterno: 'Huamán',
          apellidoMaterno: 'Quispe',
          dniRuc: '12345678',
          telefono: '987654321',
          nombreVia: 'Progreso',
          sector: 'Paccha Centro',
          codigoSuministro: 'SUM-2001',
          medidorNumero: '',
          lecturaMaxima: '',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results).toHaveLength(1);
    expect(results[0].valid).toBe(true);
    expect(results[0].parsed?.medidorNumero).toBeNull();
    expect(results[0].parsed?.medidorMarca).toBeNull();
    expect(results[0].parsed?.lecturaMaxima).toBeNull();
  });

  it('supports separated surnames (apellidoPaterno, apellidoMaterno) and derives apellidos', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          nombres: 'JUAN CARLOS',
          apellidoPaterno: 'PEREZ',
          apellidoMaterno: 'QUISPE',
          dniRuc: '12345678',
          telefono: '987654321',
          nombreVia: 'Progreso',
          sector: 'Paccha Centro',
          codigoSuministro: 'SUM-3001',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results[0].valid).toBe(true);
    expect(results[0].parsed?.nombres).toBe('Juan Carlos');
    expect(results[0].parsed?.apellidoPaterno).toBe('Perez');
    expect(results[0].parsed?.apellidoMaterno).toBe('Quispe');
    expect(results[0].parsed?.apellidos).toBe('Perez Quispe');
  });

  it('pads DNI with leading zeros when coming with fewer digits from Excel numeric format', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          nombres: 'Rosa',
          apellidoPaterno: 'Flores',
          apellidoMaterno: 'Mendoza',
          dniRuc: '8765432', // 7 digits -> should become 08765432
          telefono: '987654321',
          nombreVia: 'Los Libertadores',
          sector: 'Paccha Alta',
          codigoSuministro: 'SUM-3002',
        },
        {
          nombres: 'Carlos',
          apellidoPaterno: 'Torres',
          apellidoMaterno: 'Silva',
          dniRuc: 123456, // number with 6 digits -> should become 00123456
          telefono: '987654322',
          nombreVia: 'Los Libertadores',
          sector: 'Paccha Alta',
          codigoSuministro: 'SUM-3003',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results[0].valid).toBe(true);
    expect(results[0].parsed?.dniRuc).toBe('08765432');
    expect(results[1].valid).toBe(true);
    expect(results[1].parsed?.dniRuc).toBe('00123456');
  });

  it('validates Persona Jurídica with mandatory Razón Social and 11-digit RUC', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          'Tipo Persona (NATURAL/JURIDICA)': 'JURIDICA',
          razonSocial: 'Agropecuaria Paccha S.A.C.',
          dniRuc: '20123456789',
          telefono: '987654321',
          nombreVia: 'Carretera Central',
          sector: 'Paccha Molino',
          codigoSuministro: 'SUM-3004',
        },
        {
          'Tipo Persona (NATURAL/JURIDICA)': 'JURIDICA',
          razonSocial: '', // missing
          dniRuc: '20123456788',
          telefono: '987654321',
          nombreVia: 'Carretera Central',
          sector: 'Paccha Molino',
          codigoSuministro: 'SUM-3005',
        },
        {
          'Tipo Persona (NATURAL/JURIDICA)': 'JURIDICA',
          razonSocial: 'Comercial Paccha E.I.R.L.',
          dniRuc: '12345678', // only 8 digits, not 11
          telefono: '987654321',
          nombreVia: 'Carretera Central',
          sector: 'Paccha Molino',
          codigoSuministro: 'SUM-3006',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results[0].valid).toBe(true);
    expect(results[0].parsed?.tipoPersona).toBe('EMPRESA');
    expect(results[0].parsed?.razonSocial).toBe('AGROPECUARIA PACCHA S.A.C.');
    expect(results[0].parsed?.dniRuc).toBe('20123456789');

    expect(results[1].valid).toBe(false);
    expect(results[1].column).toBe('Razón Social');

    expect(results[2].valid).toBe(false);
    expect(results[2].column).toBe('DNI/RUC');
  });

  it('allows empty Código de Suministro for automatic correlative generation', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          nombres: 'Ana',
          apellidoPaterno: 'Vega',
          apellidoMaterno: 'Campos',
          dniRuc: '44556677',
          telefono: '987654321',
          nombreVia: 'Calle Real',
          sector: 'Paccha Centro',
          codigoSuministro: '', // empty -> auto
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results[0].valid).toBe(true);
    expect(results[0].parsed?.autoSupplyCode).toBe(true);
    expect(results[0].parsed?.codigoSuministro).toBe('');
  });

  it('supports accented and spaced headers interchangeably', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          'Tipo Persona (NATURAL/JURIDICA)': 'NATURAL',
          'Nombres': 'Carlos',
          'Apellido Paterno': 'Rojas',
          'Apellido Materno': 'Vega',
          'DNI/RUC': '22334455',
          'Teléfono': '987654321',
          'Tipo Vía': 'Av.',
          'Nombre de Vía': 'Independencia',
          'Número/Mz': '150',
          'Sector': 'Paccha Centro',
          'Consentimiento Datos (SI/NO)': 'SI',
          'Código de Suministro': 'SUM-2002',
          'Número de Medidor': 'MED-2002',
          'Lectura Máxima': '99999',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results[0].valid).toBe(true);
    expect(results[0].parsed?.nombres).toBe('Carlos');
    expect(results[0].parsed?.apellidoPaterno).toBe('Rojas');
    expect(results[0].parsed?.apellidoMaterno).toBe('Vega');
    expect(results[0].parsed?.apellidos).toBe('Rojas Vega');
    expect(results[0].parsed?.consentimientoDatos).toBe(true);
    expect(results[0].parsed?.medidorNumero).toBe('MED-2002');
    expect(results[0].parsed?.lecturaMaxima).toBe(99999);
  });

  it('rejects legacy files with only apellidos and without separated surname columns with the exact error message', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          nombres: 'Pedro',
          apellidos: 'Castro Pérez',
          dniRuc: '44556677',
          telefono: '987654321',
          nombreVia: 'Jr. Comercio',
          sector: 'Paccha Centro',
          codigoSuministro: 'SUM-2004',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results[0].valid).toBe(false);
    expect(results[0].column).toBe('Apellido Paterno / Apellido Materno');
    expect(results[0].error).toBe(
      'Use la plantilla nueva: Apellido Paterno y Apellido Materno en columnas separadas.'
    );
  });

  it('keeps length and uniqueness validation when a non-empty meter number is provided', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          nombres: 'Ana',
          apellidoPaterno: 'Torre',
          apellidoMaterno: 'Lima',
          dniRuc: '55667788',
          telefono: '987654321',
          nombreVia: 'Jr. Lima',
          sector: 'Paccha Centro',
          codigoSuministro: 'SUM-2005',
          'Nro Medidor': 'AB',
        },
        {
          nombres: 'Luis',
          apellidoPaterno: 'Paredes',
          apellidoMaterno: 'Solis',
          dniRuc: '66778899',
          telefono: '987654321',
          nombreVia: 'Jr. Lima',
          sector: 'Paccha Centro',
          codigoSuministro: 'SUM-2006',
          'Número de Medidor': 'MED-EXISTENTE',
        },
        {
          nombres: 'Rosa',
          apellidoPaterno: 'Mendoza',
          apellidoMaterno: 'Cruz',
          dniRuc: '77889900',
          telefono: '987654321',
          nombreVia: 'Jr. Lima',
          sector: 'Paccha Centro',
          codigoSuministro: 'SUM-2007',
          'N° Medidor': 'MED-DUP-FILE',
        },
        {
          nombres: 'Jorge',
          apellidoPaterno: 'Quispe',
          apellidoMaterno: 'Flores',
          dniRuc: '88990011',
          telefono: '987654321',
          nombreVia: 'Jr. Lima',
          sector: 'Paccha Centro',
          codigoSuministro: 'SUM-2008',
          medidor: 'MED-DUP-FILE',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(['MED-EXISTENTE']),
    });

    expect(results[0].valid).toBe(false);
    expect(results[1].valid).toBe(false);
    expect(results[2].valid).toBe(true);
    expect(results[3].valid).toBe(false);
  });

  it('ignores trailing ghost rows containing only default boilerplate without throwing validation errors', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          nombres: 'Julia',
          apellidoPaterno: 'Meza',
          apellidoMaterno: 'Ramos',
          dniRuc: '11223344',
          telefono: '987654321',
          nombreVia: 'Av. Perú',
          sector: 'Paccha Alta',
          codigoSuministro: 'SUM-2009',
        },
        // Ghost rows left by Excel formula or copy-pasting
        {
          'Tipo Persona (NATURAL/JURIDICA)': 'NATURAL',
          'Tipo Vía': 'Jr.',
          'Número/Mz': 'S/N',
          'Lectura Inicial': 0,
        },
        {
          nombres: '',
          apellidoPaterno: '',
          dniRuc: '',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results).toHaveLength(1);
    expect(results[0].valid).toBe(true);
    expect(results[0].parsed?.nombres).toBe('Julia');
  });

  it('supports rural phone placeholders (S/T, SIN TELEFONO, -) by assigning default 999999999', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          nombres: 'Mateo',
          apellidoPaterno: 'Quispe',
          apellidoMaterno: 'Aliaga',
          dniRuc: '33445566',
          telefono: 'S/T',
          'Dirección Legal': 'Carretera Central',
          'Localidad': 'Paccha Molino',
          codigoSuministro: 'SUM-2010',
          'N° Medidor': 'S.M.',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results).toHaveLength(1);
    expect(results[0].valid).toBe(true);
    expect(results[0].parsed?.telefono).toBe('999999999');
    expect(results[0].parsed?.nombreVia).toBe('Carretera Central');
    expect(results[0].parsed?.sector).toBe('Paccha Molino');
    expect(results[0].parsed?.medidorNumero).toBeNull();
  });
});

