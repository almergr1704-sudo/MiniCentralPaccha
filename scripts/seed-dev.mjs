#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { applicationDefault, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const args = process.argv.slice(2);
const isDevFlag = args.includes('--env=dev');
const allowProdFlag = args.includes('--allow-prod');

if (process.env.NODE_ENV === 'production' && !allowProdFlag) {
  console.error('BLOQUEADO: NODE_ENV=production detectado. Usa --allow-prod solo si estás seguro.');
  process.exit(1);
}
if (!isDevFlag && !allowProdFlag) {
  console.error('Uso seguro exclusivo para desarrollo: node scripts/seed-dev.mjs --env=dev');
  process.exit(1);
}

const config = JSON.parse(
  readFileSync(new URL('../firebase-applet-config.json', import.meta.url), 'utf8')
);

const app = getApps().length
  ? getApp()
  : initializeApp({
      credential: applicationDefault(),
      projectId: config.projectId,
    });

const db =
  config.firestoreDatabaseId && config.firestoreDatabaseId !== '(default)'
    ? getFirestore(app, config.firestoreDatabaseId)
    : getFirestore(app);

const now = new Date();
const limaIso =
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
    .format(now)
    .replace(' ', 'T') + '-05:00';

const currentMonth = limaIso.slice(0, 7);
const batch = db.batch();

batch.set(
  db.collection('settings').doc('global'),
  {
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
  },
  { merge: true }
);

const sampleClients = [
  {
    id: 'seed-cli-1',
    tipoPersona: 'PERSONA',
    nombres: 'Carlos',
    apellidos: 'Quispe Huamán',
    dniRuc: '41234561',
    telefono: '987654321',
    tipo: 'SOCIO',
    estado: 'ACTIVO',
    consentimientoDatos: true,
    consentimientoFecha: limaIso,
    direccion: { sector: 'Paccha Centro', referencia: 'Plaza Principal s/n' },
    fechaRegistro: limaIso,
    supplyCode: 'S-2026-0001',
    meterNumber: 'M-000101',
    isSocio: true,
    fase: 'MONOFASICO',
  },
  {
    id: 'seed-cli-2',
    tipoPersona: 'PERSONA',
    nombres: 'Rosa',
    apellidos: 'Mendoza Torres',
    dniRuc: '41234562',
    telefono: '987654322',
    tipo: 'USUARIO',
    estado: 'ACTIVO',
    consentimientoDatos: true,
    consentimientoFecha: limaIso,
    direccion: { sector: 'Barrio Alto', referencia: 'Jr. Progreso 210' },
    fechaRegistro: limaIso,
    supplyCode: 'S-2026-0002',
    meterNumber: 'M-000102',
    isSocio: false,
    fase: 'TRIFASICO',
  },
];

for (const c of sampleClients) {
  const { supplyCode, meterNumber, isSocio, fase, ...clientDoc } = c;
  batch.set(db.collection('clients').doc(c.id), clientDoc, { merge: true });
  batch.set(
    db.collection('medidores').doc(`seed-${meterNumber}`),
    {
      numero: meterNumber,
      codigoSuministro: supplyCode,
      marca: 'Elster',
      fase,
      lecturaInicial: 0,
      lecturaMaxima: 99999,
      fechaInstalacion: limaIso.slice(0, 10),
      activo: true,
    },
    { merge: true }
  );
  batch.set(
    db.collection('suppliesInfo').doc(supplyCode),
    {
      codigoSuministro: supplyCode,
      titularActualId: c.id,
      medidorActualId: `seed-${meterNumber}`,
      isSocio,
      faseSuministro: fase,
      estado: 'ACTIVO',
      direccion: c.direccion,
      creadoEn: limaIso,
      actualizadoEn: limaIso,
    },
    { merge: true }
  );
}

batch.set(
  db.collection('resumenes').doc(currentMonth),
  {
    periodo: currentMonth,
    totalSocios: 1,
    totalUsuarios: 1,
    totalKwh: 120,
    totalRecaudado: 360,
    totalEgresos: 90,
    facturadoMes: 85,
    morosidadPendiente: 0,
    ingresosPorCategoria: { VENTA_SERVICIO: 360 },
    egresosPorCategoria: { MANTENIMIENTO: 90 },
    generadoPorUid: 'seed-dev',
    fechaGeneracion: limaIso,
  },
  { merge: true }
);

await batch.commit();
console.log(
  `Seed de desarrollo aplicado correctamente en ${config.firestoreDatabaseId || '(default)'} (${currentMonth}).`
);
