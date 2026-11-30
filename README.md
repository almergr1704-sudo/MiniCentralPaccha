# MiniHydro PACCHA — ERP Comunal de Mini Central Hidroeléctrica

Aplicación web ERP y PWA instalable para la gestión integral de una mini central hidroeléctrica comunal. Construida con **React 19**, **TypeScript**, **Vite**, **Tailwind CSS v4**, **React Router DOM**, **Recharts**, **Zod** y **Firebase (Authentication, Firestore y Storage)**.

Todas las fechas, horas, períodos (`YYYY-MM`) y cálculos de mora operan bajo la zona horaria fija **`America/Lima`**.

---

## 1. Requisitos e Instalación

- **Node.js** 20+
- **Firebase CLI** (`npm i -g firebase-tools`) y **Google Cloud CLI (`gcloud`)** para respaldos programados.

```bash
npm install
cp .env.example .env
```

La configuración de Firebase se encuentra en `firebase-applet-config.json`.

### Scripts Disponibles

| Comando | Descripción |
| :--- | :--- |
| `npm run dev` | Inicia el servidor de desarrollo en el puerto `3000` |
| `npm run build` | Compila la aplicación optimizada para producción (`dist/`) |
| `npm run lint` | Ejecuta verificación estricta de tipos TypeScript (`tsc --noEmit`) |
| `npm test` | Ejecuta las pruebas unitarias con **Vitest** (tarifas, rollover, prorrata de comité, mora, correlativos y escape de fórmulas) |

---

## 2. Arquitectura y Control de Acceso (RBAC)

- **Autenticación:** Exclusivamente Firebase Authentication (correo y contraseña). No se almacenan contraseñas ni hashes en Firestore.
- **Primer ingreso y seguridad:** Cambio obligatorio de contraseña (`mustChangePassword`), política mínima de 10 caracteres (mayúscula, número y símbolo), bloqueo temporal tras 5 intentos fallidos y cierre por inactividad a los 30 minutos (aviso 2 minutos antes).
- **2FA (TOTP RFC 6238):** Habilitable por `ADMIN` y `TESORERO` en `/config` con código QR, códigos de respaldo de un solo uso y secreto aislado en `/admins/{uid}/private/mfa`.
- **Matriz completa de permisos:** Ver [`PERMISOS.md`](./PERMISOS.md).

---

## 3. Scripts Locales con Firebase Admin SDK (Cuenta de Servicio)

No se utilizan Cloud Functions. Las operaciones privilegiadas de **asignación de Custom Claims** y **reinicio de base de datos** se ejecutan localmente desde Node.js usando una cuenta de servicio descargada desde Firebase Console / Google Cloud IAM (nunca subas ni guardes el archivo `.json` de la cuenta de servicio en el repositorio):

```bash
export GOOGLE_APPLICATION_CREDENTIALS=/ruta/segura/tu-service-account.json
```

### A) Asignar Rol (Custom Claim) a un Usuario por Email

Asigna el claim `role` en Firebase Authentication y sincroniza `/admins/{uid}`:

```bash
node scripts/set-claims.mjs --email=usuario@paccha.pe --role=ADMIN
```

Roles válidos: `ADMIN`, `TESORERO`, `FISCALIZADOR`, `OPERATOR`, `SECRETARIO`, `VOCAL`.  
Opcionalmente puedes pasar `--estado=INACTIVO` o `--estado=ACTIVO`. Tras asignar el claim, el usuario debe cerrar sesión y volver a iniciar para renovar su token.

### B) Reinicio de Base de Datos (Protegido)

1. Descarga primero un **Respaldo Completo (JSON o Excel)** desde `/config`.
2. Completa las 3 compuertas de verificación en `/config` para auditar la solicitud en `auditLogs`.
3. Ejecuta el script local para limpiar las colecciones operativas manteniendo `/admins` y `/settings/global`:

```bash
node scripts/reset-db.mjs --confirm=REINICIAR
```

### C) Datos de Prueba (Solo Desarrollo)

El script de semilla está protegido contra ejecución en producción:

```bash
node scripts/seed-dev.mjs --env=dev
```

---

## 4. Reglas e Índices de Firebase

Despliega las reglas de seguridad (`firestore.rules`, `storage.rules`) y los índices compuestos (`firestore.indexes.json`):

```bash
firebase deploy --only firestore:rules,firestore:indexes,storage
```

---

## 5. Configurar Exportaciones Automáticas Programadas de Firestore (Google Cloud)

Para cumplir con políticas de continuidad operativa y respaldos periódicos fuera del navegador, configura exportaciones administradas de Firestore hacia un bucket de **Cloud Storage** usando **Cloud Scheduler**:

### Paso 1: Definir variables del proyecto
```bash
export PROJECT_ID="gen-lang-client-0899932762"
export DATABASE_ID="ai-studio-6c68bc40-fcb8-4b97-8f2b-d82c4e1841d6"
export BUCKET_NAME="gs://${PROJECT_ID}-paccha-backups"
export LOCATION="us-central1"

gcloud config set project "$PROJECT_ID"
```

### Paso 2: Habilitar las APIs necesarias
```bash
gcloud services enable firestore.googleapis.com \
  cloudscheduler.googleapis.com \
  storage.googleapis.com
```

### Paso 3: Crear el bucket de respaldos con retención automática (ej. 90 días)
```bash
gcloud storage buckets create "$BUCKET_NAME" \
  --location="$LOCATION" \
  --uniform-bucket-level-access
```

Opcional: aplica una regla de ciclo de vida (`lifecycle.json`) para eliminar exportaciones con más de 90 días:
```json
{
  "rule": [
    {
      "action": { "type": "Delete" },
      "condition": { "age": 90 }
    }
  ]
}
```
```bash
gcloud storage buckets update "$BUCKET_NAME" --lifecycle-file=lifecycle.json
```

### Paso 4: Otorgar permisos al Service Account de exportación
```bash
export PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format="value(projectNumber)")
export SCHEDULER_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"

# Permiso para exportar Firestore
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SCHEDULER_SA}" \
  --role="roles/datastore.importExportAdmin"

# Permiso para escribir en el bucket de respaldos
gcloud storage buckets add-iam-policy-binding "$BUCKET_NAME" \
  --member="serviceAccount:${SCHEDULER_SA}" \
  --role="roles/storage.admin"
```

### Paso 5: Crear la tarea diaria en Cloud Scheduler (02:00 a.m. hora America/Lima)
```bash
gcloud scheduler jobs create http firestore-paccha-daily-backup \
  --location="$LOCATION" \
  --schedule="0 2 * * *" \
  --time-zone="America/Lima" \
  --uri="https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}:exportDocuments" \
  --http-method=POST \
  --headers="Content-Type=application/json" \
  --message-body="{\"outputUriPrefix\":\"${BUCKET_NAME}/daily\"}" \
  --oauth-service-account-email="${SCHEDULER_SA}"
```

### Paso 6: Probar manualmente la primera exportación y restaurar ante emergencias
- **Ejecutar prueba inmediata:**
  ```bash
  gcloud scheduler jobs run firestore-paccha-daily-backup --location="$LOCATION"
  ```
- **Verificar exportaciones generadas:**
  ```bash
  gcloud storage ls "$BUCKET_NAME/daily/"
  ```
- **Restaurar un respaldo específico:**
  ```bash
  gcloud firestore import "${BUCKET_NAME}/daily/YYYY-MM-DDTHH:MM:SS_..." \
    --database="$DATABASE_ID"
  ```

---

## 6. Cumplimiento Ley N° 29733 (Perú)

El módulo `/privacidad` centraliza la Política de Tratamiento de Datos Personales, el ejercicio de derechos **ARCO**, la auditoría de consentimiento informado de socios/usuarios (`consentimientoDatos` y `consentimientoFecha`) y las plantillas oficiales de notificación por WhatsApp (`wa.me`).
