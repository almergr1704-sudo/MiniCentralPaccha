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

describe('validateClientImportRows — medidor y lecturaMaxima opcionales', () => {
  it('accepts rows without medidorNumero and sets medidorNumero and lecturaMaxima to null', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          tipoPersona: 'PERSONA',
          nombres: 'María',
          apellidos: 'Huamán Quispe',
          dniRuc: '12345678',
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

  it('supports accented and spaced headers for Número de Medidor, N° Medidor, Nro Medidor, and Lectura Máxima', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          nombres: 'Carlos',
          apellidos: 'Rojas Vega',
          dniRuc: '22334455',
          codigoSuministro: 'SUM-2002',
          'Número de Medidor': 'MED-2002',
          'Lectura Máxima': '99999',
        },
        {
          nombres: 'Lucía',
          apellidos: 'Díaz Soto',
          dniRuc: '33445566',
          codigoSuministro: 'SUM-2003',
          'N° Medidor': 'MED-2003',
          'Lectura Máxima': '',
        },
        {
          nombres: 'Pedro',
          apellidos: 'Castro Pérez',
          dniRuc: '44556677',
          codigoSuministro: 'SUM-2004',
          'Nro Medidor': 'MED-2004',
        },
      ],
      existingDnis: new Set(),
      existingSupplies: new Set(),
      existingMeters: new Set(),
    });

    expect(results.every((r) => r.valid)).toBe(true);
    expect(results[0].parsed?.medidorNumero).toBe('MED-2002');
    expect(results[0].parsed?.lecturaMaxima).toBe(99999);
    expect(results[1].parsed?.medidorNumero).toBe('MED-2003');
    expect(results[1].parsed?.lecturaMaxima).toBeNull();
    expect(results[2].parsed?.medidorNumero).toBe('MED-2004');
    expect(results[2].parsed?.lecturaMaxima).toBeNull();
  });

  it('keeps length and uniqueness validation when a non-empty meter number is provided', () => {
    const results = validateClientImportRows({
      rawRows: [
        {
          nombres: 'Ana',
          apellidos: 'Torre Lima',
          dniRuc: '55667788',
          codigoSuministro: 'SUM-2005',
          'Nro Medidor': 'AB',
        },
        {
          nombres: 'Luis',
          apellidos: 'Paredes Solis',
          dniRuc: '66778899',
          codigoSuministro: 'SUM-2006',
          'Número de Medidor': 'MED-EXISTENTE',
        },
        {
          nombres: 'Rosa',
          apellidos: 'Mendoza Cruz',
          dniRuc: '77889900',
          codigoSuministro: 'SUM-2007',
          'N° Medidor': 'MED-DUP-FILE',
        },
        {
          nombres: 'Jorge',
          apellidos: 'Quispe Flores',
          dniRuc: '88990011',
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
});
