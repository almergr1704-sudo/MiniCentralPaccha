#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { applicationDefault, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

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

function stableStringify(input) {
  if (input === null || input === undefined) return 'null';
  if (typeof input !== 'object') return JSON.stringify(input);
  if (Array.isArray(input)) {
    return `[${input.map(stableStringify).join(',')}]`;
  }
  const keys = Object.keys(input).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(input[k])}`).join(',')}}`;
}

const existingAdminSnap = await db.collection('admins').doc(userRecord.uid).get();
const prevRole = existingAdminSnap.exists ? existingAdminSnap.data()?.role || null : null;
const prevEstado = existingAdminSnap.exists ? existingAdminSnap.data()?.estado || null : null;
const fechaLima = getLimaIsoTimestamp();

await db.collection('admins').doc(userRecord.uid).set(
  {
    uid: userRecord.uid,
    email: (userRecord.email || email).toLowerCase(),
    role,
    estado,
    twoFactorRequired: role === 'ADMIN' || role === 'TESORERO',
    actualizadoEn: fechaLima,
  },
  { merge: true }
);

const latestAuditSnap = await db
  .collection('auditLogs')
  .orderBy('timestamp', 'desc')
  .limit(1)
  .get();
const latestHash =
  !latestAuditSnap.empty &&
  typeof latestAuditSnap.docs[0].data()?.hash === 'string' &&
  /^[a-f0-9]{64}$/.test(latestAuditSnap.docs[0].data().hash)
    ? latestAuditSnap.docs[0].data().hash
    : '0'.repeat(64);

const valoresAntes = existingAdminSnap.exists
  ? { role: prevRole, estado: prevEstado }
  : null;
const valoresDespues = {
  fecha: fechaLima,
  accion: 'ASIGNAR_CLAIMS_Y_ROL',
  coleccionesAfectadas: 'admins',
  uid: userRecord.uid,
  email: (userRecord.email || email).toLowerCase(),
  role,
  estado,
};

const hash = createHash('sha256')
  .update(
    stableStringify({
      previousHash: latestHash,
      uid: 'CLI_ADMIN_SDK',
      rol: 'ADMIN',
      accion: 'ACTUALIZAR',
      modulo: 'USUARIOS',
      documentoAfectado: `admins/${userRecord.uid}`,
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
  accion: 'ACTUALIZAR',
  modulo: 'USUARIOS',
  documentoAfectado: `admins/${userRecord.uid}`,
  valoresAntes,
  valoresDespues,
  fechaLima,
  previousHash: latestHash,
  hash,
  timestamp: FieldValue.serverTimestamp(),
});

console.log(
  `Custom claim { role: "${role}" } y estado "${estado}" aplicados a ${userRecord.email} (uid: ${userRecord.uid}).\n` +
    `Registro de auditoría creado en auditLogs/${auditRef.id} (${fechaLima}).\n` +
    'Nota: Si el usuario ya tenía sesión abierta, debe cerrar sesión y volver a iniciar para refrescar su token.'
);
