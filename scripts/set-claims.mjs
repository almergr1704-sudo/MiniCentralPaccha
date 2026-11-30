#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { applicationDefault, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const VALID_ROLES = new Set([
  'ADMIN',
  'TESORERO',
  'FISCALIZADOR',
  'OPERATOR',
  'SECRETARIO',
  'VOCAL',
]);

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const eqIdx = arg.indexOf('=');
    if (eqIdx === -1) {
      out[arg.slice(2)] = 'true';
    } else {
      out[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
    }
  }
  return out;
}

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

const args = parseArgs(process.argv.slice(2));
const role = String(args.role || '').toUpperCase();
const email = args.email ? String(args.email).trim().toLowerCase() : '';
const uidArg = args.uid ? String(args.uid).trim() : '';
const estado = args.estado ? String(args.estado).toUpperCase() : 'ACTIVO';

if (!VALID_ROLES.has(role) || (!email && !uidArg) || !['ACTIVO', 'INACTIVO'].includes(estado)) {
  console.error(
    'Uso:\n' +
      '  export GOOGLE_APPLICATION_CREDENTIALS=/ruta/tu-service-account.json\n' +
      '  node scripts/set-claims.mjs --email=usuario@dominio.com --role=ADMIN|TESORERO|FISCALIZADOR|OPERATOR|SECRETARIO|VOCAL [--estado=ACTIVO|INACTIVO]'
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

const auth = getAuth(app);
const db =
  config.firestoreDatabaseId && config.firestoreDatabaseId !== '(default)'
    ? getFirestore(app, config.firestoreDatabaseId)
    : getFirestore(app);

const userRecord = uidArg ? await auth.getUser(uidArg) : await auth.getUserByEmail(email);

await auth.setCustomUserClaims(userRecord.uid, { role });
await auth.updateUser(userRecord.uid, { disabled: estado !== 'ACTIVO' });

await db.collection('admins').doc(userRecord.uid).set(
  {
    uid: userRecord.uid,
    email: (userRecord.email || email).toLowerCase(),
    role,
    estado,
    twoFactorRequired: role === 'ADMIN' || role === 'TESORERO',
    actualizadoEn: getLimaIsoTimestamp(),
  },
  { merge: true }
);

console.log(
  `Custom claim { role: "${role}" } y estado "${estado}" aplicados a ${userRecord.email} (uid: ${userRecord.uid}).\n` +
    'Nota: Si el usuario ya tenía sesión abierta, debe cerrar sesión y volver a iniciar para refrescar su token.'
);
