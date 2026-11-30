#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { applicationDefault, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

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
  'observaciones',
  'counters',
  'auditLogs',
];

for (const name of COLLECTIONS) {
  process.stdout.write(`Limpiando colección ${name}... `);
  await db.recursiveDelete(db.collection(name));
  console.log('OK');
}

console.log(
  `Base de datos (${config.firestoreDatabaseId || '(default)'}) reiniciada. /admins y /settings/global preservados.`
);
