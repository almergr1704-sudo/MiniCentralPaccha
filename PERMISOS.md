# Matriz de Permisos — MiniHydro PACCHA

Sistema de Control de Acceso Basado en Roles (**RBAC**) aplicado en cliente (`AuthGuard` + `RoleGuard`) y validado en servidor mediante Custom Claims (`request.auth.token.role`) en `firestore.rules` y `storage.rules`.

## Roles del Sistema

| Rol | Descripción | Ruta Inicial por Defecto |
| :--- | :--- | :--- |
| **ADMIN** | Administrador general del sistema con control total | `/` |
| **TESORERO** | Gestión financiera, clientes, suministros, cobranza, sueldos y reportes | `/` |
| **FISCALIZADOR** | Supervisión integral de solo lectura, auditoría y registro de observaciones | `/` |
| **OPERATOR** | Operador de campo encargado de lecturas de consumo y evidencias | `/consumo` |
| **SECRETARIO** | Gestión de asambleas, actas, asistencias y apelación de multas | `/reuniones` |
| **VOCAL** | Consulta y exportación de reportes institucionales | `/reportes` |

---

## Matriz Rol × Módulo × Acción

Leyenda: **L** = Leer / Listar · **C** = Crear · **E** = Editar / Actualizar · **A** = Anular / Cambiar Estado · **EX** = Exportar · **—** = Sin acceso

| Módulo / Ruta | ADMIN | TESORERO | FISCALIZADOR | OPERATOR | SECRETARIO | VOCAL |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Dashboard** (`/`) | L | L | L | — | — | — |
| **Clientes y Suministros** (`/clientes`) | L, C, E, A, EX | L, C, E, A, EX | L, EX | — *(solo lectura DB)* | — *(solo lectura DB)* | — |
| **Medidores** (`/clientes` / `/consumo`) | L, C, E, A | L, C, E, A | L | L *(lectura)* | L *(lectura)* | — |
| **Trabajadores de Planta** (`/trabajadores`) | L, C, E, A | L, C, E, A | — *(acceso DB solo ADMIN/TESORERO)* | — | — | — |
| **Consumo y Lecturas** (`/consumo`) | L, C, E, A, EX | L, E *(pago)*, A, EX | L, EX | L, C *(lecturas)* | — | — |
| **Recibos y Cobranza** (`/recibos`) | L, C, E *(cobro)*, EX | L, C, E *(cobro)*, EX | L, EX | — | — | — |
| **Finanzas, Cierres y Resúmenes** (`/finanzas`) | L, C, E, A, EX | L, C, E, A, EX | L, EX | — | — | — |
| **Pago de Sueldos** (`/finanzas`) | L, C, A, EX | L, C, A, EX | L, EX | — | — | — |
| **Reuniones y Asistencia** (`/reuniones`) | L, C, E, A, EX | L, EX | L, EX | — | L, C, E, A, EX | — |
| **Multas** (`/reuniones` / `/finanzas`) | L, C, E, A | L, E *(cobro)* | L | — | L, C, E *(apelación)* | — |
| **Reportes** (`/reportes`) | L, EX | L, EX | L, EX | — | — | L, EX |
| **Observaciones** (`/observaciones`) | L, C, E | L | L, C, E | — | — | — |
| **Usuarios** (`/usuarios`) | L, C, E, A | — | — | — | — | — |
| **Auditoría** (`/auditoria`) | L, Verificar Cadena | — | L, Verificar Cadena | — | — | — |
| **Configuración Tarifas/Parámetros** (`/config`) | L, E | L | L | — | — | — |
| **Comité Directivo** (`/config`) | L, C, E | L | L | — | — | — |
| **Respaldo, Reinicio y Contadores** (`/config`) | L, C, E, EX | — | — | — | — | — |
| **Seguridad 2FA TOTP** (`/config`) | L, C, E *(propia)* | L, C, E *(propia)* | — | — | — | — |
| **Privacidad Ley 29733 y WhatsApp** (`/privacidad`) | L, E *(consent.)* | L, E *(consent.)* | L | L *(política/wa.me)* | L *(política/wa.me)* | L *(política/wa.me)* |
| **Mi Cuenta / Cambio de Contraseña** (`/cambiar-contrasena`, `/config`) | L, E *(propia)* | L, E *(propia)* | L, E *(propia)* | L, E *(propia)* | L, E *(propia)* | L, E *(propia)* |
| **Contadores Atómicos** (`counters`) | L, Init/Tx | L, Incremento Tx | — | L, Incremento Tx | L, Incremento Tx | — |
| **Storage Evidencias** (`/evidencias/...`) | Subir (≤1MB), Leer | Leer | Leer | Subir (≤1MB) | — | — |

---

## Notas de Seguridad y Cumplimiento

1. **Inmutabilidad Financiera y de Consumos:** Las colecciones `consumptions`, `transactions`, `fines`, `pagosSueldos` y `counters` prohíben el borrado físico (`allow delete: if false` en `firestore.rules`). Las correcciones se realizan mediante estados (`ANULADO`) y transacciones de reversa referenciadas (`transaccionOrigenId`).
2. **Auditoría Encadenada:** La colección `auditLogs` es estrictamente *append-only* (`allow update, delete: if false`). Todo usuario autenticado puede registrar acciones atribuibles exclusivamente a su propio `uid` y `rol`, encadenadas mediante hash SHA-256 verificable en `/auditoria`.
3. **Fuente de Verdad de Suministros:** `suppliesInfo/{codigoSuministro}` concentra el estado, titular actual (`titularActualId`), dirección propia e historial en `/titulares`. No se duplica un arreglo de suministros dentro de `clients`.
4. **Política de Contraseñas y 2FA:** Mínimo 10 caracteres incluyendo al menos una mayúscula, un número y un símbolo. El flag `mustChangePassword` en `/admins/{uid}` obliga al cambio en el primer inicio de sesión antes de habilitar cualquier módulo. `ADMIN` y `TESORERO` disponen de 2FA TOTP (RFC 6238) con secreto aislado en `/admins/{uid}/private/mfa`.
5. **Privacidad Ley N° 29733 (Perú):** Todo titular cuenta con registro de consentimiento informado (`consentimientoDatos` y `consentimientoFecha`) auditado y enmascaramiento por defecto de DNI/RUC y sueldos.

