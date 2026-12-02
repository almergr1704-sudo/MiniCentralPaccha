import type jsPDFType from 'jspdf';
import { formatLimaDateTime } from './timezone';

export async function generateUserManualPDF(): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(11, 14, 20);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('MINIHIDRO PACCHA — MANUAL DE USUARIO DEL SISTEMA ERP', 14, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    `Guía Operativa por Roles y Flujos Críticos · Emitido: ${formatLimaDateTime(new Date())} (America/Lima)`,
    14,
    24
  );

  autoTable(doc, {
    startY: 42,
    head: [['Rol', 'Módulos Habilitados', 'Responsabilidad Principal']],
    body: [
      [
        'ADMIN',
        'Todos los módulos',
        'Tarifas, usuarios, custom claims, 2FA, condonación de multas, reapertura de cierres, respaldo y reinicio.',
      ],
      [
        'TESORERO',
        'Dashboard, Clientes, Trabajadores, Consumo, Finanzas, Reuniones, Reportes, Config',
        'Nueva venta, cobranza parcial/total, sueldos, egresos, pre-corte/corte, conciliación y cierre mensual.',
      ],
      [
        'FISCALIZADOR',
        'Módulos de consulta, Reportes, Auditoría, Observaciones',
        'Supervisión en solo lectura, verificación de cadena SHA-256 y registro de observaciones.',
      ],
      [
        'OPERATOR',
        'Consumo y Lecturas, Mi Cuenta',
        'Registro mensual de lecturas (online y cola offline), evidencias fotográficas y reinicios de medidor.',
      ],
      [
        'SECRETARIO',
        'Reuniones y Asambleas, Mi Cuenta',
        'Convocatorias WhatsApp, toma de asistencia en tiempo real, actas PDF, multas y apelaciones.',
      ],
      [
        'VOCAL',
        'Reportes, Mi Cuenta',
        'Consulta y exportación PDF/Excel de resúmenes consolidados e indicadores de morosidad.',
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
  });

  const y1 = ((doc as jsPDFType & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110) + 6;

  autoTable(doc, {
    startY: y1,
    head: [['Proceso Operativo', 'Reglas y Pasos Clave']],
    body: [
      [
        '1. Autenticación y 2FA',
        'Inicio con Firebase Auth (email/contraseña >=10 chars con mayúscula, número y símbolo). Primer ingreso exige cambio de contraseña. Cierre por inactividad a los 30 min (aviso 2 min antes). ADMIN y TESORERO cuentan con verificación en dos pasos TOTP.',
      ],
      [
        '2. Nueva Venta (Clientes)',
        'Desde Dashboard o Gestión de Clientes -> "Nueva Venta". Registra cliente o busca existente, asigna suministro único (medidor y lectura máxima opcionales) y emite comprobante VS-AAAA en transacción atómica.',
      ],
      [
        '3. Lecturas y Facturación',
        'Registra lectura mensual (suministros sin medidor muestran "Sin medidor asignado" hasta asignar uno; calcula kWh con soporte de vuelta a cero si el medidor tiene lecturaMaxima, aplica mínimo, recargo trifásico y exoneración de Comité). Sin internet guarda en IndexedDB.',
      ],
      [
        '4. Cobranza, Reversa y Corte',
        'Permite pagos parciales, adelantados y cálculo de mora. Prohibido borrar documentos: las anulaciones generan estado ANULADO + transacción de reversa. Corte exige flujo ACTIVO -> PRE-CORTE -> CORTADO.',
      ],
      [
        '5. Cierre Mensual y Reportes',
        'Cierra período /cierres/YYYY-MM bloqueando ediciones en UI y Firestore Rules. Reportes consolidados exportables a Excel/PDF con escape de fórmulas.',
      ],
      [
        '6. Respaldo y Privacidad',
        'Descarga respaldo JSON/Excel desde Configuración. La pantalla Privacidad implementa consentimiento informado Ley N° 29733 (Perú) y plantillas WhatsApp wa.me.',
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [16, 185, 129], textColor: [15, 23, 42] },
    styles: { fontSize: 8.5, cellPadding: 2.6 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 46 } },
  });

  doc.save('Manual_Usuario_MiniHydro_PACCHA.pdf');
}
