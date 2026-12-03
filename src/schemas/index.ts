import { z } from 'zod';

// Regex & Helpers
export const ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
export const YYYY_MM_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
export const YYYY_MM_DD_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const RECIBO_NO_REGEX = /^REC-\d{4}-(0[1-9]|1[0-2])-\d{4,}$/;
export const SUPPLY_CODE_REGEX = /^[A-Z0-9-]{3,32}$/;

// Enums
export const RoleEnum = z.enum([
  'ADMIN',
  'TESORERO',
  'FISCALIZADOR',
  'OPERATOR',
  'SECRETARIO',
  'VOCAL',
]);
export type UserRole = z.infer<typeof RoleEnum>;

export const PersonTypeEnum = z.enum(['PERSONA', 'EMPRESA']);
export const ClientTypeEnum = z.enum(['SOCIO', 'USUARIO']);
export const ServiceStatusEnum = z.enum(['ACTIVO', 'INACTIVO', 'PRE_CORTE', 'CORTADO']);
export const PhaseTypeEnum = z.enum(['MONOFASICO', 'TRIFASICO']);
export const MeterStatusEnum = z.enum(['ACTIVO', 'INACTIVO', 'AVERIADO', 'RETIRADO']);
export const ConsumptionPaymentStatusEnum = z.enum(['PENDIENTE', 'PARCIAL', 'PAGADO', 'ANULADO']);
export const TransactionTypeEnum = z.enum(['INGRESO', 'EGRESO']);
export const TransactionStatusEnum = z.enum(['VIGENTE', 'ANULADO']);
export const PaymentMethodEnum = z.enum(['EFECTIVO', 'TRANSFERENCIA', 'TARJETA']);
export const IncomeCategoryEnum = z.enum([
  'CONSUMO',
  'APORTE',
  'MULTA',
  'RECONEXION',
  'TRANSFERENCIA',
  'PAGO_EXTRAORDINARIO',
  'VENTA_SERVICIO',
  'OTROS',
]);
export const ExpenseCategoryEnum = z.enum([
  'MANTENIMIENTO',
  'MATERIALES',
  'SUELDOS',
  'EQUIPOS',
  'ADMINISTRATIVOS',
  'OTROS',
]);
export const AttendanceStatusEnum = z.enum([
  'ASISTIO',
  'FALTA_JUSTIFICADA',
  'FALTA_INJUSTIFICADA',
]);
export const MeetingStatusEnum = z.enum(['PROGRAMADA', 'EN_CURSO', 'FINALIZADA', 'CANCELADA']);
export const FineStatusEnum = z.enum([
  'PENDIENTE',
  'PARCIAL',
  'PAGADO',
  'PAGADA',
  'EXONERADO',
  'CONDONADA',
  'APELADA',
  'ANULADO',
]);
export const AppealStatusEnum = z.enum(['NINGUNA', 'EN_REVISION', 'ACEPTADA', 'RECHAZADA']);
export const WorkerStatusEnum = z.enum(['ACTIVO', 'INACTIVO']);
export const AuditActionEnum = z.enum([
  'CREAR',
  'ACTUALIZAR',
  'ANULAR',
  'REPORTE',
  'LOGIN',
  'LOGOUT',
  'VER_DATO_SENSIBLE',
]);
export const AuditModuleEnum = z.enum([
  'AUTH',
  'USUARIOS',
  'CLIENTES',
  'SUMINISTROS',
  'MEDIDORES',
  'TRABAJADORES',
  'CONSUMOS',
  'FINANZAS',
  'REUNIONES',
  'MULTAS',
  'REPORTES',
  'OBSERVACIONES',
  'CONFIGURACION',
  'AUDITORIA',
  'SISTEMA',
]);
export const CounterTypeEnum = z.enum(['REC', 'S', 'VS', 'TR']);
export type CounterType = z.infer<typeof CounterTypeEnum>;

// Password Policy: >= 10 chars, >= 1 uppercase, >= 1 number, >= 1 symbol
export const PasswordPolicySchema = z
  .string()
  .min(10, 'La contraseña debe tener al menos 10 caracteres.')
  .max(128, 'La contraseña no puede superar los 128 caracteres.')
  .regex(/[A-Z]/, 'Debe incluir al menos una letra mayúscula.')
  .regex(/[0-9]/, 'Debe incluir al menos un número.')
  .regex(/[^A-Za-z0-9]/, 'Debe incluir al menos un símbolo especial.');

export const StructuredAddressSchema = z.object({
  tipoVia: z.string().trim().min(1).max(40),
  nombreVia: z.string().trim().min(1).max(120),
  numeroDireccion: z.string().trim().max(30).default('S/N'),
  sector: z.string().trim().min(1).max(80),
  referenciaDireccion: z.string().trim().max(200).optional().default(''),
});

// 1. clients (SIN arreglo duplicado de suministros; se consulta suppliesInfo por titularActualId)
export const ClientSchema = z
  .object({
    id: z.string().regex(ID_REGEX).optional(),
    tipoPersona: PersonTypeEnum,
    nombres: z.string().trim().max(100).optional(),
    apellidoPaterno: z.string().trim().max(60).optional(),
    apellidoMaterno: z.string().trim().max(60).optional(),
    apellidos: z.string().trim().max(120).optional(),
    razonSocial: z.string().trim().max(180).optional(),
    dniRuc: z
      .string()
      .trim()
      .regex(/^(\d{8}|\d{11})$/, 'Debe ser un DNI (8 dígitos) o RUC (11 dígitos) válido.'),
    telefono: z.string().trim().min(6).max(20),
    correo: z.string().trim().email().max(120).optional().or(z.literal('')),
    direccion: StructuredAddressSchema,
    tipo: ClientTypeEnum,
    estado: ServiceStatusEnum,
    consentimientoDatos: z.boolean(),
    consentimientoFecha: z.string().max(40).optional(),
    fechaRegistro: z.string().min(10).max(40),
    preCorteFechaNotificacion: z.string().max(40).optional(),
    preCorteFechaLimite: z.string().max(40).optional(),
    preCorteObservacion: z.string().max(300).optional(),
    preCorteNotificadoPorUid: z.string().regex(ID_REGEX).optional(),
    createdByUid: z.string().regex(ID_REGEX),
  })
  .superRefine((data, ctx) => {
    if (data.tipoPersona === 'PERSONA') {
      if (!data.nombres || data.nombres.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['nombres'],
          message: 'Los nombres son obligatorios para Persona Natural.',
        });
      }
      if (!data.apellidos || data.apellidos.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['apellidos'],
          message: 'Los apellidos son obligatorios para Persona Natural.',
        });
      }
    } else if (!data.razonSocial || data.razonSocial.trim().length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['razonSocial'],
        message: 'La razón social es obligatoria para Persona Jurídica.',
      });
    }
  });
export type ClientInput = z.infer<typeof ClientSchema>;

// 2. suppliesInfo/{codigoSuministro} (FUENTE DE VERDAD del suministro)
export const SupplyInfoSchema = z.object({
  codigoSuministro: z.string().trim().regex(SUPPLY_CODE_REGEX),
  titularActualId: z.string().regex(ID_REGEX),
  faseSuministro: PhaseTypeEnum,
  isSocio: z.boolean(),
  fechaSocio: z.string().max(40).optional(),
  direccionPropia: StructuredAddressSchema,
  medidorActualId: z.string().regex(ID_REGEX).nullable().optional(),
  estado: ServiceStatusEnum,
  fechaCreacion: z.string().min(10).max(40),
  actualizadoEn: z.string().min(10).max(40),
  preCorteFechaNotificacion: z.string().max(40).optional(),
  preCorteFechaLimite: z.string().max(40).optional(),
  preCorteObservacion: z.string().max(300).optional(),
  preCorteNotificadoPorUid: z.string().regex(ID_REGEX).optional(),
  createdByUid: z.string().regex(ID_REGEX),
});
export type SupplyInfoInput = z.infer<typeof SupplyInfoSchema>;

// Subcolección /suppliesInfo/{codigoSuministro}/titulares/{titularId}
export const SupplyTitularHistorySchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  clientId: z.string().regex(ID_REGEX),
  nombreTitular: z.string().trim().min(2).max(200),
  dniRuc: z.string().trim().regex(/^(\d{8}|\d{11})$/),
  fechaInicio: z.string().min(10).max(40),
  fechaFin: z.string().max(40).nullable().optional(),
  motivoCambio: z.string().trim().min(3).max(250),
  comprobanteTransferencia: z.string().max(64).optional(),
  registradoPorUid: z.string().regex(ID_REGEX),
});
export type SupplyTitularHistoryInput = z.infer<typeof SupplyTitularHistorySchema>;

// 3. medidores
export const MeterChangeEntrySchema = z.object({
  fecha: z.string().min(10).max(40),
  codigoSuministro: z.string().regex(SUPPLY_CODE_REGEX).nullable().optional(),
  motivo: z.string().trim().min(3).max(250),
  lecturaCierre: z.number().min(0),
  registradoPorUid: z.string().regex(ID_REGEX),
});

export const MedidorSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  numero: z.string().trim().min(3).max(40),
  marca: z.string().trim().min(2).max(60),
  fase: PhaseTypeEnum,
  fechaInstalacion: z.string().regex(YYYY_MM_DD_REGEX),
  estado: MeterStatusEnum,
  lecturaInicial: z.number().min(0),
  lecturaMaxima: z.number().positive().nullable().optional(),
  codigoSuministroActual: z.string().regex(SUPPLY_CODE_REGEX).nullable().optional(),
  historialCambios: z.array(MeterChangeEntrySchema).max(50).default([]),
  createdByUid: z.string().regex(ID_REGEX),
});
export type MedidorInput = z.infer<typeof MedidorSchema>;

// 4. consumptions
export const ConsumptionSchema = z
  .object({
    id: z.string().regex(ID_REGEX).optional(),
    clientId: z.string().regex(ID_REGEX),
    codigoSuministro: z.string().regex(SUPPLY_CODE_REGEX),
    medidorId: z.string().regex(ID_REGEX).nullable().optional(),
    mes: z.string().regex(YYYY_MM_REGEX, 'Formato de mes debe ser YYYY-MM.'),
    fechaLectura: z.string().min(10).max(40),
    lecturaAnterior: z.number().min(0),
    lecturaActual: z.number().min(0),
    reinicioMedidor: z.boolean().optional(),
    lecturaMaximaUtilizada: z.number().positive().nullable().optional(),
    kwh: z.number().min(0),
    montoCalculado: z.number().min(0),
    saldo: z.number().min(0),
    estadoPago: ConsumptionPaymentStatusEnum,
    reciboNo: z.string().regex(RECIBO_NO_REGEX),
    evidenciaUrl: z.string().url().max(500).optional(),
    evidenciaPath: z.string().max(300).optional(),
    observacion: z.string().max(300).optional(),
    motivoAnulacion: z.string().max(300).optional(),
    esRetroactiva: z.boolean().optional(),
    motivoRetroactiva: z.string().max(300).optional(),
    motivoEdicion: z.string().max(300).optional(),
    editedByUid: z.string().regex(ID_REGEX).optional(),
    editedAt: z.string().max(40).optional(),
    fechaPago: z.string().max(40).optional(),
    comprobantePago: z.string().max(64).optional(),
    metodoPago: PaymentMethodEnum.optional(),
    montoMora: z.number().min(0).optional(),
    moraPagada: z.number().min(0).optional(),
    exoneradoComite: z.boolean().optional(),
    diasExonerados: z.number().int().min(0).max(31).optional(),
    descuentoExoneracion: z.number().min(0).optional(),
    ultimaReversaTxId: z.string().regex(ID_REGEX).optional(),
    createdByUid: z.string().regex(ID_REGEX),
  })
  .superRefine((data, ctx) => {
    if (data.lecturaActual < data.lecturaAnterior) {
      if (!data.reinicioMedidor) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lecturaActual'],
          message: 'La lectura actual no puede ser menor a la lectura anterior salvo reinicio de medidor.',
        });
      } else if (
        data.lecturaMaximaUtilizada == null ||
        data.lecturaMaximaUtilizada < data.lecturaAnterior
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lecturaMaximaUtilizada'],
          message:
            'La lectura es menor a la anterior. Registre la lectura máxima del medidor o use Cambio de medidor.',
        });
      }
    }
    if (data.saldo > data.montoCalculado) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['saldo'],
        message: 'El saldo pendiente no puede exceder el monto calculado.',
      });
    }
  });
export type ConsumptionInput = z.infer<typeof ConsumptionSchema>;

// 5. transactions
export const TransactionSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  tipo: TransactionTypeEnum,
  categoria: z.union([IncomeCategoryEnum, ExpenseCategoryEnum]),
  monto: z.number().min(0),
  montoMora: z.number().min(0).optional(),
  fecha: z.string().min(10).max(40),
  mes: z.string().regex(YYYY_MM_REGEX).optional(),
  descripcion: z.string().trim().min(3).max(300),
  destinatario: z.string().trim().max(150).optional(),
  clientId: z.string().regex(ID_REGEX).optional(),
  codigoSuministro: z.string().regex(SUPPLY_CODE_REGEX).optional(),
  consumptionId: z.string().regex(ID_REGEX).optional(),
  fineId: z.string().regex(ID_REGEX).optional(),
  pagoSueldoId: z.string().regex(ID_REGEX).optional(),
  comprobante: z.string().trim().min(3).max(64),
  metodoPago: PaymentMethodEnum,
  conciliado: z.boolean().default(false),
  estado: TransactionStatusEnum.default('VIGENTE'),
  esReversa: z.boolean().optional(),
  esAdelanto: z.boolean().optional(),
  transaccionOrigenId: z.string().regex(ID_REGEX).optional(),
  motivoAnulacion: z.string().max(300).optional(),
  createdByUid: z.string().regex(ID_REGEX),
});
export type TransactionInput = z.infer<typeof TransactionSchema>;

// 6. meetings & fines
export const MeetingSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  fecha: z.string().min(10).max(40),
  horaTermino: z.string().max(20).optional(),
  motivo: z.string().trim().min(3).max(200),
  lugar: z.string().trim().min(2).max(150),
  temas: z.string().max(1500).optional(),
  acta: z.string().max(10000).optional(),
  invitados: z.enum(['SOCIO', 'TODOS']),
  estado: MeetingStatusEnum,
  asistencia: z.record(z.string(), AttendanceStatusEnum).default({}),
  createdByUid: z.string().regex(ID_REGEX),
});

export const FineSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  clientId: z.string().regex(ID_REGEX),
  clientName: z.string().trim().max(200).optional(),
  codigoSuministro: z.string().regex(SUPPLY_CODE_REGEX).optional(),
  meetingId: z.string().regex(ID_REGEX).optional(),
  monto: z.number().min(0),
  saldo: z.number().min(0).optional(),
  montoMora: z.number().min(0).optional(),
  motivo: z.string().trim().min(3).max(250),
  estadoPago: FineStatusEnum,
  estadoApelacion: AppealStatusEnum.default('NINGUNA'),
  detalleApelacion: z.string().max(500).optional(),
  motivoCondonacion: z.string().max(500).optional(),
  condonadoPorUid: z.string().regex(ID_REGEX).optional(),
  fechaPago: z.string().max(40).optional(),
  comprobantePago: z.string().max(64).optional(),
  ultimaReversaTxId: z.string().regex(ID_REGEX).optional(),
  fecha: z.string().min(10).max(40),
  createdByUid: z.string().regex(ID_REGEX),
});

// 7. trabajadores & pagosSueldos
export const TrabajadorSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  nombres: z.string().trim().min(2).max(100),
  apellidos: z.string().trim().min(2).max(120),
  dni: z.string().trim().regex(/^\d{8}$/, 'DNI debe tener 8 dígitos.'),
  cargo: z.string().trim().min(2).max(100),
  sueldoMensual: z.number().min(0),
  telefono: z.string().max(20).optional(),
  correo: z.string().email().max(120).optional().or(z.literal('')),
  direccion: z.string().max(200).optional(),
  estado: WorkerStatusEnum,
  fechaRegistro: z.string().min(10).max(40),
  createdByUid: z.string().regex(ID_REGEX),
});

export const PagoSueldoSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  trabajadorId: z.string().regex(ID_REGEX),
  trabajadorNombreCompleto: z.string().trim().min(3).max(200),
  trabajadorDni: z.string().regex(/^\d{8}$/),
  trabajadorCargo: z.string().trim().min(2).max(100),
  monto: z.number().min(0),
  mesPagado: z.string().regex(YYYY_MM_REGEX),
  fechaPago: z.string().min(10).max(40),
  comprobante: z.string().trim().min(3).max(64),
  estado: TransactionStatusEnum.default('VIGENTE'),
  observaciones: z.string().max(300).optional(),
  motivoAnulacion: z.string().max(300).optional(),
  ultimaReversaTxId: z.string().regex(ID_REGEX).optional(),
  createdByUid: z.string().regex(ID_REGEX),
});

// 8. comites, cierres, resumenes, observaciones
export const CommitteeMemberSchema = z.object({
  clientId: z.string().regex(ID_REGEX),
  nombreCompleto: z.string().trim().min(3).max(200),
  supplyCodeExonerado: z.string().regex(SUPPLY_CODE_REGEX).optional(),
});

export const CommitteeSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  nombrePeriodo: z.string().trim().min(3).max(120),
  fechaInicio: z.string().regex(YYYY_MM_DD_REGEX),
  fechaFin: z.string().regex(YYYY_MM_DD_REGEX),
  presidente: CommitteeMemberSchema,
  secretario: CommitteeMemberSchema,
  tesorero: CommitteeMemberSchema,
  fiscalizador: CommitteeMemberSchema,
  vocal: CommitteeMemberSchema.optional(),
  activo: z.boolean(),
  createdByUid: z.string().regex(ID_REGEX),
  createdAt: z.string().min(10).max(40),
});

export const CierreSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  mes: z.string().regex(YYYY_MM_REGEX),
  totalIngresos: z.number().min(0),
  totalEgresos: z.number().min(0),
  saldoFinal: z.number(),
  morosidad: z.number().min(0).default(0),
  cerradoPorUid: z.string().regex(ID_REGEX),
  fechaCierre: z.string().min(10).max(40),
  estado: z.enum(['ABIERTO', 'CERRADO']),
  observaciones: z.string().max(500).optional(),
  reabiertoPorUid: z.string().regex(ID_REGEX).optional(),
  fechaReapertura: z.string().max(40).optional(),
  motivoReapertura: z.string().max(500).optional(),
});

export const ResumenSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  periodo: z.string().min(4).max(20),
  totalSocios: z.number().int().min(0),
  totalUsuarios: z.number().int().min(0),
  totalKwh: z.number().min(0),
  totalRecaudado: z.number().min(0),
  totalEgresos: z.number().min(0),
  facturadoMes: z.number().min(0).optional(),
  morosidadPendiente: z.number().min(0).optional(),
  ingresosPorCategoria: z.record(z.string(), z.number().min(0)).optional(),
  egresosPorCategoria: z.record(z.string(), z.number().min(0)).optional(),
  ultimaLecturaId: z.string().regex(ID_REGEX).optional(),
  generadoPorUid: z.string().regex(ID_REGEX),
  fechaGeneracion: z.string().min(10).max(40),
});

export const KwhResumenSchema = z.object({
  id: z.string().regex(YYYY_MM_REGEX).optional(),
  periodo: z.string().regex(YYYY_MM_REGEX),
  totalKwh: z.number().min(0),
  ultimaLecturaId: z.string().regex(ID_REGEX),
  generadoPorUid: z.string().regex(ID_REGEX),
  fechaGeneracion: z.string().min(10).max(40),
});
export type KwhResumenInput = z.infer<typeof KwhResumenSchema>;

export const ObservacionSchema = z.object({
  id: z.string().regex(ID_REGEX).optional(),
  titulo: z.string().trim().min(4).max(160),
  moduloAfectado: AuditModuleEnum,
  referenciaId: z.string().max(128).optional(),
  detalle: z.string().trim().min(10).max(2000),
  severidad: z.enum(['BAJA', 'MEDIA', 'ALTA', 'CRITICA']),
  estado: z.enum(['ABIERTA', 'EN_SEGUIMIENTO', 'SUBSANADA']),
  respuestaAdmin: z.string().max(1000).optional(),
  creadoPorUid: z.string().regex(ID_REGEX),
  creadoPorEmail: z.string().email().max(120),
  fechaRegistro: z.string().min(10).max(40),
});

// 9. admins (mirror without passwords or hashes) + private MFA secret subdoc
export const AdminProfileSchema = z.object({
  uid: z.string().regex(ID_REGEX),
  email: z.string().email().max(120),
  role: RoleEnum,
  nombres: z.string().trim().min(1).max(100),
  apellidos: z.string().trim().min(1).max(120),
  mustChangePassword: z.boolean(),
  estado: WorkerStatusEnum,
  twoFactorRequired: z.boolean().optional(),
  twoFactorEnabled: z.boolean().optional(),
  twoFactorUpdatedAt: z.string().max(40).optional(),
  actualizadoEn: z.string().max(40).optional(),
});
export type AdminProfile = z.infer<typeof AdminProfileSchema>;

export const MfaPrivateSchema = z.object({
  secret: z.string().regex(/^[A-Z2-7]{16,64}$/),
  enabled: z.boolean(),
  enrolledAt: z.string().min(10).max(40),
  backupHashes: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(10).default([]),
});
export type MfaPrivate = z.infer<typeof MfaPrivateSchema>;

// 10. auditLogs (append-only chained log)
export const AuditLogSchema = z.object({
  id: z.string().optional(),
  uid: z.string().regex(ID_REGEX),
  rol: RoleEnum,
  usuarioEmail: z.string().email().max(120).optional(),
  accion: AuditActionEnum,
  modulo: AuditModuleEnum,
  documentoAfectado: z.string().min(1).max(200),
  valoresAntes: z.record(z.string(), z.unknown()).nullable(),
  valoresDespues: z.record(z.string(), z.unknown()).nullable(),
  fechaLima: z.string().min(10).max(40),
  previousHash: z.string().regex(/^[a-f0-9]{64}$/),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  timestamp: z.unknown(),
});
export type AuditLogRecord = z.infer<typeof AuditLogSchema>;

// 11. counters (REC-YYYY, S-YYYY, VS-YYYY, TR-YYYY)
export const CounterDocIdRegex = /^(REC|S|VS|TR)-\d{4}$/;
export const CounterSchema = z.object({
  tipo: CounterTypeEnum,
  anio: z.number().int().min(2020).max(2100),
  currentCount: z.number().int().min(0),
  actualizadoEn: z.string().min(10).max(40),
});

// 12. settings/global
export const GlobalSettingsSchema = z.object({
  costoSocio: z.number().min(0),
  costoUsuario: z.number().min(0),
  costoTrifasico: z.number().min(0),
  multaReunion: z.number().min(0),
  costoReconexion: z.number().min(0),
  consumoMinimo: z.number().min(0),
  ventaNuevoServicio: z.number().min(0),
  diasGracia: z.number().int().min(0).max(90),
  mesesParaCorte: z.number().int().min(1).max(24).default(3),
  porcentajeMora: z.number().min(0).max(100),
});
export type GlobalSettings = z.infer<typeof GlobalSettingsSchema>;
