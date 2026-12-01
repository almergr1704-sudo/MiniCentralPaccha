# Guía de Despliegue de Reglas e Índices — MiniHydro PACCHA

Este documento detalla los comandos oficiales de **Firebase CLI** para publicar las reglas de seguridad de Firestore, las reglas de Cloud Storage y los índices compuestos del proyecto.

## 1. Configuración del Proyecto

Según `firebase-applet-config.json`:

- **Project ID:** `gen-lang-client-0899932762`
- **Firestore Database ID:** `ai-studio-6c68bc40-fcb8-4b97-8f2b-d82c4e1841d6`
- **Storage Bucket:** `gen-lang-client-0899932762.firebasestorage.app`

Archivos fuente en el repositorio:

- `firestore.rules` — Reglas RBAC, validaciones de esquema, reversas atómicas, aislamiento de `resumenes` y candado de meses cerrados.
- `firestore.indexes.json` — Índices compuestos para `consumptions`, `transactions`, `fines`, `pagosSueldos`, `observaciones` y `suppliesInfo`.
- `storage.rules` — Reglas de acceso y límite de 1 MB para evidencias en `evidencias/{allPaths=**}`.

## 2. Preparación de Firebase CLI

Si aún no tienes `firebase-tools` instalado o no has iniciado sesión:

```bash
npm install -g firebase-tools
firebase login
firebase use gen-lang-client-0899932762
```

Si ejecutas el despliegue desde un entorno limpio sin `firebase.json`, asegúrate de contar con un `firebase.json` en la raíz apuntando explícitamente a la base de datos nombrada:

```json
{
  "firestore": {
    "database": "ai-studio-6c68bc40-fcb8-4b97-8f2b-d82c4e1841d6",
    "rules": "firestore.rules",
    "indexes": "firestore.indexes.json"
  },
  "storage": {
    "rules": "storage.rules"
  }
}
```

## 3. Comandos de Publicación Individual

### Publicar solo reglas de Firestore (`firestore.rules`)

```bash
firebase deploy --only firestore:rules --project gen-lang-client-0899932762
```

### Publicar solo índices de Firestore (`firestore.indexes.json`)

```bash
firebase deploy --only firestore:indexes --project gen-lang-client-0899932762
```

### Publicar solo reglas de Cloud Storage (`storage.rules`)

```bash
firebase deploy --only storage --project gen-lang-client-0899932762
```

## 4. Publicación Completa (Reglas + Índices + Storage)

```bash
firebase deploy --only firestore,storage --project gen-lang-client-0899932762
```

## 5. Verificación Post-Despliegue

1. En **Firebase Console → Firestore → Rules**, confirma la fecha de la última versión publicada sobre la base `ai-studio-6c68bc40-fcb8-4b97-8f2b-d82c4e1841d6`.
2. En **Firebase Console → Firestore → Indexes**, verifica que los 9 índices compuestos definidos en `firestore.indexes.json` alcancen el estado **Enabled** (pueden tardar unos minutos si existen datos previos).
3. En **Firebase Console → Storage → Rules**, verifica que `storage.rules` esté activo para `gen-lang-client-0899932762.firebasestorage.app`.
4. Si necesitas asignar roles (`custom claims`) o ejecutar tareas administrativas locales, utiliza los scripts incluidos con tu cuenta de servicio:
   - `node scripts/set-claims.mjs --email=admin@paccha.local --role=ADMIN`
   - `node scripts/reset-db.mjs --confirm=REINICIAR`

## 6. Pruebas de Reglas con Emulador Local

Requiere Node.js y Java (JRE 11+) instalados localmente:

```bash
firebase emulators:exec --only firestore --project gen-lang-client-0899932762 "npm run test:rules"
```
