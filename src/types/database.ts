/**
 * Tipos del modelo de datos de Nexo (esquema `public` de Supabase).
 * La autenticación (users, sessions, accounts) la gestiona el adaptador de
 * NextAuth en el esquema `next_auth`.
 */
export type TransactionType = "expense" | "income";
export type TransactionSource = "manual" | "photo" | "voice" | "recurring" | "chat" | "import";

export interface Profile {
  id: string; // = next_auth.users.id
  display_name: string | null;
  currency: string; // ISO 4217, p.ej. "EUR"
  monthly_budget: number | null; // límite de gasto mensual global
  notification_prefs: { grupo_invite: boolean; grupo_gasto: boolean };
  created_at: string;
}

export interface Transaction {
  id: string;
  user_id: string;
  type: TransactionType;
  amount: number; // siempre positivo; el signo lo da `type`
  category: string | null; // null para ingresos; key de una categoría por defecto o personalizada
  description: string | null;
  merchant: string | null;
  occurred_at: string; // fecha del movimiento (ISO date)
  source: TransactionSource;
  receipt_url: string | null; // foto del ticket en Storage
  recurring_rule_id: string | null;
  vacation_id: string | null;
  ai_confidence: number | null; // 0..1 si lo categorizó la IA
  created_at: string;
}

export interface CategoryBudget {
  id: string;
  user_id: string;
  category: string;
  monthly_limit: number;
}

export interface RecurringRule {
  id: string;
  user_id: string;
  type: TransactionType;
  amount: number;
  category: string | null;
  description: string | null;
  day_of_month: number; // 1..31 (se recorta al último día real del mes al generar la transacción)
  active: boolean;
  /** "YYYY-MM" del último mes en que se generó la transacción. */
  last_generated_month: string | null;
  created_at: string;
}


export interface SavingsCategory {
  id: string;
  user_id: string;
  name: string;
  monthly_plan: number; // importe planificado a ahorrar cada mes (modo fijo)
  target_amount: number | null; // objetivo total (modo por plazo)
  target_date: string | null; // fecha límite del objetivo (modo por plazo)
  sort_order: number;
  created_at: string;
}

export type SavingsEntrySource = "plan" | "manual";

export interface SavingsEntry {
  id: string;
  user_id: string;
  category_id: string | null;
  amount: number; // puede ser negativo (retirada/ajuste)
  month: string; // "YYYY-MM"
  source: SavingsEntrySource;
  note: string | null;
  created_at: string;
}

export type VacationStatus = "active" | "closed";

export interface VacationPeriod {
  id: string;
  user_id: string;
  name: string;
  budget: number;
  start_date: string;
  end_date: string | null;
  status: VacationStatus;
  summary: Record<string, unknown> | null; // resumen al cerrar
  created_at: string;
  grupo_id: string | null; // grupo de "En conjunto" vinculado para la pestaña Saldos
}

// Categoría de gasto personalizada, creada por el usuario además de las
// 10 categorías por defecto (fijas en el código, ver `src/lib/constants.ts`).
export interface CustomCategory {
  id: string;
  user_id: string;
  label: string;
  icon: string;
  sort_order: number;
  created_at: string;
}

export interface AiRecommendation {
  id: string;
  user_id: string;
  month: string; // "YYYY-MM"
  title: string;
  content: string;
  severity: "info" | "warning" | "critical";
  created_at: string;
}

// ─── Grupos (gastos compartidos) ─────────────────────────────────────────────

export type GrupoMiembroStatus = "pending" | "accepted" | "rejected";

export interface Grupo {
  id: string;
  name: string;
  created_by: string;
  created_at: string;
  /** Si es true, los gastos nuevos vienen premarcados como "del fondo común" (tipo "bote"). */
  fondo_comun: boolean;
  /** Importe total del fondo común, si se conoce (para mostrar % gastado). */
  fondo_comun_total: number | null;
}

export interface GrupoMiembro {
  id: string;
  grupo_id: string;
  user_id: string;
  invited_by: string;
  status: GrupoMiembroStatus;
  created_at: string;
  // campos enriquecidos en queries
  display_name: string | null;
  email: string | null;
}

export type GrupoGastoTipo = "repartido" | "bote";

export interface GrupoGasto {
  id: string;
  grupo_id: string;
  paid_by: string;
  description: string;
  amount: number;
  occurred_at: string;
  created_at: string;
  /** "bote": gasto cubierto por un fondo común, no genera deuda entre miembros. */
  tipo: GrupoGastoTipo;
}

export interface GrupoGastoParte {
  id: string;
  gasto_id: string;
  user_id: string;
  amount: number;
  settled: boolean;
  settled_at: string | null;
  // Nombre/email en el momento de consultar, aunque el participante ya no
  // sea miembro actual del grupo (evita mostrar el user_id en crudo).
  display_name: string | null;
  email: string | null;
}

// Balance neto de un miembro con respecto al usuario actual en un grupo.
// Se calcula con un algoritmo de simplificación de deudas sobre el neto
// global de cada miembro del grupo (no solo la deuda directa por pares), así
// que puede haber menos entradas (o net=0 para todos) de las que habría
// sumando las deudas de cada gasto una a una.
export interface GrupoBalance {
  user_id: string;
  display_name: string | null;
  email: string | null;
  net: number; // positivo = te deben, negativo = debes
}

// Pago registrado para saldar un balance simplificado (puede cancelar deuda
// que en realidad involucra a un tercero, ver supabase/migrations/0016).
export interface GrupoSettlement {
  id: string;
  grupo_id: string;
  from_user: string;
  to_user: string;
  amount: number;
  created_at: string;
}

// Aportación de dinero al fondo común de un grupo (el "ingreso" del fondo).
export interface GrupoAportacion {
  id: string;
  grupo_id: string;
  user_id: string;
  description: string | null;
  amount: number;
  occurred_at: string;
  created_at: string;
  // campos enriquecidos en queries
  display_name: string | null;
  email: string | null;
}

// Grupo con todo el detalle necesario para la UI
export interface GrupoConDetalle {
  id: string;
  name: string;
  created_by: string;
  fondo_comun: boolean;
  fondo_comun_total: number | null;
  /** Suma de los gastos tipo "bote" (fondo común) del grupo. */
  fondoComunGastado: number;
  members: GrupoMiembro[];
  gastos: (GrupoGasto & { partes: GrupoGastoParte[]; paid_by_name: string | null })[];
  /** Aportaciones al fondo común, más recientes primero. */
  aportaciones: GrupoAportacion[];
  balances: GrupoBalance[];
  /** Nombre del viaje de Vacaciones vinculado a este grupo, si lo hay. */
  linkedVacationName: string | null;
}

// Invitación pendiente de responder
export interface GrupoInvite {
  grupo_id: string;
  grupo_name: string;
  invited_by_name: string | null;
  invited_by_email: string | null;
  created_at: string;
}

export interface GruposData {
  grupos: GrupoConDetalle[];
  pendingInvites: GrupoInvite[];
}

// Notificación en app (campanita): alertas de presupuesto, etc.
export type NotificationType = "budget_alert";

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  read: boolean;
  created_at: string;
}
