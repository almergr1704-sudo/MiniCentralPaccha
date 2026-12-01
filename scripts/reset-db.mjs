#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { applicationDefault, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

function getLimaIsoTimestamp() {
  return (
    new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .format(new Date())
      .replace(' ', 'T') + '-05:00'
  );
}

function stableStringify(input) {
  if (input === null || input === undefined) return 'null';
  if (typeof input !== 'object') return JSON.stringify(input);
  if (Array.isArray(input)) {
    return `[${input.map(stableStringify).join(',')}]`;
  }
  const keys = Object.keys(input).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(input[k])}`).join(',')}}`;
}

const args = process.argv.slice(2);
if (!args.includes('--confirm=REINICIAR')) {
  console.error(
    'SEGURIDAD: Este script limpia las colecciones operativas de Firestore (conserva /admins y /settings/global).\n' +
      'Descarga primero un respaldo completo desde Configuración (/config), valida las 3 compuertas y luego ejecuta:\n' +
      '  export GOOGLE_APPLICATION_CREDENTIALS=/ruta/tu-service-account.json\n' +
      '  node scripts/reset-db.mjs --confirm=REINICIAR'
  );
  process.exit(1);
}

if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  console.warn(
    'Aviso: GOOGLE_APPLICATION_CREDENTIALS no está definido. Se intentará usar Application Default Credentials (ADC).'
  );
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

const COLLECTIONS = [
  'clients',
  'suppliesInfo',
  'medidores',
  'consumptions',
  'transactions',
  'meetings',
  'fines',
  'trabajadores',
  'pagosSueldos',
  'comites',
  'cierres',
  'resumenes',
  'kwhResumenes',
  'observaciones',
  'counters',
  'auditLogs',
];

for (const name of COLLECTIONS) {
  process.stdout.write(`Limpiando colección ${name}... `);
  await db.recursiveDelete(db.collection(name));
  console.log('OK');
}

const fechaLima = getLimaIsoTimestamp();
const previousHash = '0'.repeat(64);
const valoresAntes = null;
const valoresDespues = {
  fecha: fechaLima,
  accion: 'REINICIO_BASE_DATOS',
  coleccionesAfectadas: COLLECTIONS.join(', '),
  preservadas: 'admins, settings/global',
};

const hash = createHash('sha256')
  .update(
    stableStringify({
      previousHash,
      uid: 'CLI_ADMIN_SDK',
      rol: 'ADMIN',
      accion: 'ANULAR',
      modulo: 'SISTEMA',
      documentoAfectado: 'database/reset',
      valoresAntes,
      valoresDespues,
      fechaLima,
    })
  )
  .digest('hex');

const auditRef = await db.collection('auditLogs').add({
  uid: 'CLI_ADMIN_SDK',
  rol: 'ADMIN',
  usuarioEmail: 'cli-admin-sdk@paccha.local',
  accion: 'ANULAR',
  modulo: 'SISTEMA',
  documentoAfectado: 'database/reset',
  valoresAntes,
  valoresDespues,
  fechaLima,
  previousHash,
  hash,
  timestamp: FieldValue.serverTimestamp(),
});

console.log(
  `Base de datos (${config.firestoreDatabaseId || '(default)'}) reiniciada. /admins y /settings/global preservados.\n` +
    `Registro de auditoría creado en auditLogs/${auditRef.id} (${fechaLima}).`
);
