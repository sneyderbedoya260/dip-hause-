import { sql } from 'drizzle-orm';
import { pgTable, text, integer, bigint, boolean, timestamp, index } from 'drizzle-orm/pg-core';

const id = () => text('id').primaryKey().$defaultFn(() => crypto.randomUUID());
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();

export const washes = pgTable('washes', {
  id: id(), name: text('name').notNull(), description: text('description').notNull().default(''),
  priceCop: integer('price_cop').notNull(), durationMin: integer('duration_min').notNull(),
  active: boolean('active').notNull().default(true), createdAt: createdAt(),
});
export const products = pgTable('products', {
  id: id(), name: text('name').notNull(), description: text('description').notNull().default(''),
  priceCop: integer('price_cop').notNull(),
  active: boolean('active').notNull().default(true), createdAt: createdAt(),
});
export const washExtras = pgTable('wash_extras', {
  id: id(), washId: text('wash_id').notNull(), name: text('name').notNull(), description: text('description').notNull().default(''),
  priceCop: integer('price_cop').notNull(), durationMin: integer('duration_min').notNull().default(0), position: integer('position').notNull().default(0),
}, t => [index('wash_extras_wash_idx').on(t.washId)]);
export const media = pgTable('media', {
  id: id(), ownerType: text('owner_type', { enum: ['wash', 'product'] }).notNull(), ownerId: text('owner_id').notNull(),
  kind: text('kind', { enum: ['image', 'video'] }).notNull(), url: text('url').notNull(), position: integer('position').notNull().default(0),
}, t => [index('media_owner_idx').on(t.ownerType, t.ownerId)]);
export const appointments = pgTable('appointments', {
  id: id(), code: text('code').notNull(), washId: text('wash_id').notNull(), washName: text('wash_name').notNull(),
  priceCop: integer('price_cop').notNull(), durationMin: integer('duration_min').notNull(),
  date: text('date').notNull(), time: text('time').notNull(),
  customerName: text('customer_name').notNull(), phone: text('phone').notNull(), email: text('email').notNull(),
  vehicle: text('vehicle').notNull(), plate: text('plate').notNull(),
  paidAt: ts('paid_at'), privacyAcceptedAt: ts('privacy_accepted_at'),
  evidencePurged: boolean('evidence_purged').notNull().default(false), // true = las evidencias se borraron por la política de retención
  extras: text('extras').notNull().default('[]'), // JSON [{name, priceCop, durationMin}] con el precio al momento de reservar
  userId: text('user_id'), assignedTo: text('assigned_to'), // cliente con cuenta y empleado asignado
  address: text('address').notNull(), refs: text('refs').notNull().default(''), notes: text('notes').notNull().default(''),
  status: text('status', { enum: ['pendiente', 'confirmada', 'completada', 'cancelada'] }).notNull().default('pendiente'),
  paymentMethod: text('payment_method', { enum: ['mercadopago', 'cash'] }).notNull(),
  paymentStatus: text('payment_status', { enum: ['por_pagar', 'anticipo', 'pagado'] }).notNull().default('por_pagar'), // anticipo = ya pagó el adelanto; falta el saldo
  depositCop: integer('deposit_cop').notNull().default(0), paidCop: integer('paid_cop').notNull().default(0), // anticipo exigido y dinero realmente recibido
  mpPreferenceId: text('mp_preference_id'), mpPaymentId: text('mp_payment_id'), createdAt: createdAt(),
}, t => [
  index('appointments_date_idx').on(t.date, t.time), // disponibilidad, calendario, reportes
  index('appointments_paid_idx').on(t.paidAt), // reportes: dinero que entró
  index('appointments_assigned_idx').on(t.assignedTo),
  index('appointments_user_idx').on(t.userId),
]);
export const settings = pgTable('settings', {
  id: integer('id').primaryKey(), days: text('days').notNull().default('1,2,3,4,5,6'),
  openHour: integer('open_hour').notNull().default(8), closeHour: integer('close_hour').notNull().default(18),
  evidenceRetentionDays: integer('evidence_retention_days').notNull().default(365), // 0 = no borrar nunca
});

export const users = pgTable('users', {
  id: id(), email: text('email').notNull().unique(), name: text('name').notNull(), phone: text('phone').notNull().default(''),
  role: text('role', { enum: ['admin', 'employee', 'customer'] }).notNull(),
  passwordHash: text('password_hash'), // null = cuenta creada con Google (puede crear una contraseña con «olvidé mi contraseña»)
  googleSub: text('google_sub').unique(), // identificador estable de la cuenta de Google vinculada
  avatarUrl: text('avatar_url'),
  emailVerifiedAt: ts('email_verified_at'),
  failedLogins: integer('failed_logins').notNull().default(0), lockedUntil: ts('locked_until'),
  active: boolean('active').notNull().default(true),
  totpSecret: text('totp_secret'), // cifrado (AES-256-GCM); 2FA TOTP del personal
  totpEnabledAt: ts('totp_enabled_at'), totpLastStep: integer('totp_last_step').notNull().default(0), // anti-reutilización de códigos
  recoveryHashes: text('recovery_hashes').notNull().default('[]'), privacyAcceptedAt: ts('privacy_accepted_at'),
  lastLoginAt: ts('last_login_at'), createdAt: createdAt(),
}, t => [index('users_role_idx').on(t.role)]);
/** Sesiones en el servidor: el cookie solo lleva un token aleatorio; aquí se guarda su hash. Se pueden revocar. */
export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(), userId: text('user_id').notNull(), audience: text('audience', { enum: ['staff', 'customer'] }).notNull(),
  createdAt: ts('created_at').notNull(), lastSeenAt: ts('last_seen_at').notNull(),
  expiresAt: ts('expires_at').notNull(), absoluteExpiresAt: ts('absolute_expires_at').notNull(),
  ip: text('ip').notNull().default(''), userAgent: text('user_agent').notNull().default(''),
}, t => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)]);
export const authTokens = pgTable('auth_tokens', {
  id: id(), userId: text('user_id').notNull(), type: text('type', { enum: ['reset', 'verify', 'mfa'] }).notNull(), attempts: integer('attempts').notNull().default(0), tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(), usedAt: ts('used_at'),
}, t => [index('auth_tokens_user_idx').on(t.userId, t.type)]);
/** Registro de correos: la clave dedupeKey evita enviar dos veces el mismo recordatorio. */
export const notifications = pgTable('notifications', {
  id: id(), dedupeKey: text('dedupe_key').notNull().unique(), kind: text('kind').notNull(), appointmentId: text('appointment_id'), userId: text('user_id'),
  toEmail: text('to_email').notNull(), status: text('status', { enum: ['pending', 'sent', 'failed'] }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(1), lastError: text('last_error'),
  createdAt: createdAt(), updatedAt: ts('updated_at').notNull().defaultNow(), sentAt: ts('sent_at'),
});

/** Evidencias (fotos/videos) del estado del vehículo que el cliente sube al agendar. Privadas: solo las ve el personal autorizado y el dueño de la cita. */
export const evidence = pgTable('evidence', {
  id: id(), appointmentId: text('appointment_id'), // null = subida pero aún sin cita (se borra a las 24 h si no se usa)
  kind: text('kind', { enum: ['image', 'video'] }).notNull(),
  fileName: text('file_name').notNull(), // clave del archivo en el almacenamiento (disco o S3/R2)
  originalName: text('original_name').notNull().default(''), contentType: text('content_type').notNull().default(''),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull().default(0), ip: text('ip').notNull().default(''), createdAt: createdAt(),
}, t => [
  index('evidence_appointment_idx').on(t.appointmentId),
  index('evidence_orphans_idx').on(t.createdAt).where(sql`${t.appointmentId} is null`), // limpieza de evidencias sin cita
]);

/** Pedidos de productos (carrito). El total se calcula en el servidor con los precios vigentes. */
export const orders = pgTable('orders', {
  id: id(), code: text('code').notNull(), userId: text('user_id'),
  customerName: text('customer_name').notNull(), phone: text('phone').notNull(), email: text('email').notNull(),
  delivery: text('delivery', { enum: ['pickup', 'envio'] }).notNull(), address: text('address').notNull().default(''), notes: text('notes').notNull().default(''),
  totalCop: integer('total_cop').notNull(), paymentMethod: text('payment_method', { enum: ['mercadopago', 'cash'] }).notNull(),
  paymentStatus: text('payment_status', { enum: ['por_pagar', 'pagado'] }).notNull().default('por_pagar'), paidAt: ts('paid_at'),
  status: text('status', { enum: ['nuevo', 'listo', 'entregado', 'cancelado'] }).notNull().default('nuevo'),
  mpPreferenceId: text('mp_preference_id'), mpPaymentId: text('mp_payment_id'), privacyAcceptedAt: ts('privacy_accepted_at'), createdAt: createdAt(),
}, t => [index('orders_created_idx').on(t.createdAt), index('orders_paid_idx').on(t.paidAt), index('orders_user_idx').on(t.userId)]);
export const orderItems = pgTable('order_items', {
  id: id(), orderId: text('order_id').notNull(), productId: text('product_id').notNull(), name: text('name').notNull(), priceCop: integer('price_cop').notNull(), qty: integer('qty').notNull(),
}, t => [index('order_items_order_idx').on(t.orderId)]);

/** Límite de intentos compartido entre instancias (Vercel/Render escalan a varias): clave → contador y ventana. */
export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(), n: integer('n').notNull().default(0), resetAt: ts('reset_at').notNull(),
}, t => [index('rate_limits_reset_idx').on(t.resetAt)]);

