"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/server";
import { requireUserId, materializeRecurring, getGrupos, getCategories } from "@/lib/data/queries";
import { monthKey } from "@/lib/format";
import { budgetState, crossedThreshold, getCategory, type BudgetState } from "@/lib/constants";
import { sendEmail } from "@/lib/email/send";
import { grupoInviteEmail, grupoGastoEmail } from "@/lib/email/templates";
import { assertUnderLimit } from "@/lib/billing";
import { sendPushNotification } from "@/lib/push";

/** Rango ISO [primer día, último día] del mes en curso (componentes locales). */
function currentMonthRange() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const p = (n: number) => String(n).padStart(2, "0");
  return {
    start: `${y}-${p(m + 1)}-01`,
    end: `${y}-${p(m + 1)}-${p(new Date(y, m + 1, 0).getDate())}`,
  };
}

export type ActionResult = { ok: true } | { ok: false; error: string; upgradeRequired?: boolean };

/** Aviso de que un gasto acaba de cruzar un umbral de presupuesto (75/90/100%). */
export interface BudgetAlert {
  scope: "global" | "category";
  label: string;
  pct: number;
  state: BudgetState;
}

/** Texto de la notificación (push + campanita) para un aviso de presupuesto. */
function budgetAlertCopy(a: BudgetAlert): { title: string; body: string } {
  if (a.state === "blocked") {
    return { title: "Límite superado", body: `Has superado el límite de ${a.label} (${a.pct}%).` };
  }
  if (a.state === "alert") {
    return { title: "Cerca del límite", body: `Vas por el ${a.pct}% de ${a.label}.` };
  }
  return { title: "Aviso de presupuesto", body: `Vas por el ${a.pct}% de ${a.label}.` };
}

/**
 * Registra en la campanita (tabla notifications) y envía un push por cada
 * aviso de presupuesto recién cruzado. No falla el flujo que la llama si
 * algo sale mal (igual que sendPushNotification): es un "extra".
 */
async function notifyBudgetAlerts(userId: string, alerts: BudgetAlert[]): Promise<void> {
  if (alerts.length === 0) return;
  try {
    await Promise.all(
      alerts.map(async (a) => {
        const { title, body } = budgetAlertCopy(a);
        await supabaseAdmin().from("notifications").insert({
          user_id: userId,
          type: "budget_alert",
          title,
          body,
          data: { scope: a.scope, pct: a.pct, state: a.state },
        });
        await sendPushNotification(userId, { title, body, data: { type: "budget_alert", scope: a.scope } });
      }),
    );
  } catch (e) {
    console.error("Error notificando alerta de presupuesto:", e);
  }
}

/** Marca como leídas todas las notificaciones pendientes del usuario (campanita). */
export async function markNotificationsRead(): Promise<ActionResult> {
  const userId = await requireUserId();
  const { error } = await supabaseAdmin()
    .from("notifications")
    .update({ read: true })
    .eq("user_id", userId)
    .eq("read", false);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// --- Añadir movimiento (gasto o ingreso) -----------------------------------

const txSchema = z.object({
  type: z.enum(["expense", "income"]),
  amount: z.coerce.number().positive("El importe debe ser mayor que 0"),
  category: z.string().trim().min(1).max(60).nullable().optional(),
  merchant: z.string().trim().max(120, "El comercio no puede superar los 120 caracteres").optional(),
  description: z.string().trim().max(240, "La descripción no puede superar los 240 caracteres").optional(),
  occurred_at: z.string().optional(),
  source: z.enum(["manual", "photo", "voice", "chat", "import"]).default("manual"),
  vacation_id: z.string().uuid().nullable().optional(),
  receipt_url: z.string().max(400).nullable().optional(),
  ai_confidence: z.coerce.number().min(0).max(1).nullable().optional(),
});

export async function createTransaction(input: unknown): Promise<ActionResult & { alerts?: BudgetAlert[] }> {
  const userId = await requireUserId();
  const parsed = txSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const d = parsed.data;

  const alerts: BudgetAlert[] = [];

  // Los límites (global, por categoría) solo aplican a gastos.
  if (d.type === "expense" && !d.vacation_id) {
    const category = d.category ?? "otros";
    const [{ data: profile }, { data: catBudget }] = await Promise.all([
      supabaseAdmin().from("profiles").select("monthly_budget").eq("id", userId).maybeSingle(),
      supabaseAdmin()
        .from("category_budgets")
        .select("monthly_limit")
        .eq("user_id", userId)
        .eq("category", category)
        .maybeSingle(),
    ]);

    const globalLimit = profile?.monthly_budget ? Number(profile.monthly_budget) : null;
    const catLimit = catBudget?.monthly_limit ? Number(catBudget.monthly_limit) : null;

    if (globalLimit || catLimit) {
      const { start, end } = currentMonthRange();
      const { data: tx } = await supabaseAdmin()
        .from("transactions")
        .select("amount, category")
        .eq("user_id", userId)
        .eq("type", "expense")
        .is("vacation_id", null)
        .gte("occurred_at", start)
        .lte("occurred_at", end);
      const expenses = (tx as { amount: number; category: string | null }[]) ?? [];

      if (globalLimit) {
        const spentBefore = expenses.reduce((a, e) => a + Number(e.amount), 0);
        const spentAfter = spentBefore + d.amount;
        const before = budgetState(spentBefore, globalLimit);
        const after = budgetState(spentAfter, globalLimit);
        if (crossedThreshold(before, after)) {
          alerts.push({ scope: "global", label: "tu presupuesto global", pct: Math.round((spentAfter / globalLimit) * 100), state: after });
        }
      }

      if (catLimit) {
        const spentBefore = expenses.filter((e) => e.category === category).reduce((a, e) => a + Number(e.amount), 0);
        const spentAfter = spentBefore + d.amount;
        const before = budgetState(spentBefore, catLimit);
        const after = budgetState(spentAfter, catLimit);
        if (crossedThreshold(before, after)) {
          const categories = await getCategories(userId);
          alerts.push({ scope: "category", label: getCategory(category, categories).label, pct: Math.round((spentAfter / catLimit) * 100), state: after });
        }
      }
    }
  }

  const { error } = await supabaseAdmin().from("transactions").insert({
    user_id: userId,
    type: d.type,
    amount: d.amount,
    category: d.type === "income" ? null : d.category ?? "otros",
    merchant: d.merchant || null,
    description: d.description || null,
    occurred_at: d.occurred_at || new Date().toISOString().slice(0, 10),
    source: d.source,
    vacation_id: d.vacation_id ?? null,
    receipt_url: d.receipt_url ?? null,
    ai_confidence: d.ai_confidence ?? null,
  });
  if (error) return { ok: false, error: error.message };
  await notifyBudgetAlerts(userId, alerts);
  revalidatePath("/dashboard", "layout");
  return { ok: true, alerts: alerts.length ? alerts : undefined };
}

// --- Importar movimientos en bloque (extracto bancario) --------------------

// A diferencia de txSchema, la categoría aquí es texto libre: los gastos se
// normalizan contra las categorías reales del usuario al insertar, pero los
// ingresos importados admiten cualquier texto (igual que en el alta manual).
const bulkTxRowSchema = z.object({
  type: z.enum(["expense", "income"]),
  amount: z.coerce.number().positive("El importe debe ser mayor que 0"),
  category: z.string().trim().max(60).nullable().optional(),
  description: z.string().trim().max(240).optional(),
  occurred_at: z.string().optional(),
});
const bulkTxSchema = z.array(bulkTxRowSchema).min(1).max(400);

export async function createTransactionsBulk(
  input: unknown,
): Promise<ActionResult & { inserted?: number }> {
  const userId = await requireUserId();
  const parsed = bulkTxSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const categoryKeys = new Set((await getCategories(userId)).map((c) => c.key));
  const rows = parsed.data.map((d) => {
    const cat = d.category?.trim() || "";
    return {
      user_id: userId,
      type: d.type,
      amount: d.amount,
      category: d.type === "income" ? (cat || null) : (categoryKeys.has(cat) ? cat : "otros"),
      merchant: null,
      description: d.description || null,
      occurred_at: d.occurred_at || new Date().toISOString().slice(0, 10),
      source: "import" as const,
      receipt_url: null,
      ai_confidence: null,
    };
  });
  const { error } = await supabaseAdmin().from("transactions").insert(rows);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true, inserted: rows.length };
}

// --- Añadir ingreso (con categoría libre: Salario, Otros, o personalizada) --

const incomeSchema = z.object({
  amount: z.coerce.number().positive("El importe debe ser mayor que 0"),
  category: z.string().trim().min(1, "La categoría es obligatoria").max(60, "La categoría no puede superar los 60 caracteres"),
  description: z.string().trim().max(240, "La descripción no puede superar los 240 caracteres").optional(),
  occurred_at: z.string().optional(),
});

export async function createIncome(input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = incomeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const d = parsed.data;
  const { error } = await supabaseAdmin().from("transactions").insert({
    user_id: userId,
    type: "income",
    amount: d.amount,
    category: d.category,
    // Se guarda también como "merchant" para que se muestre como título del movimiento.
    merchant: d.category,
    description: d.description || null,
    occurred_at: d.occurred_at || new Date().toISOString().slice(0, 10),
    source: "manual",
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

/** Elimina un movimiento (gasto o ingreso) del usuario. */
export async function deleteTransaction(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!id) return { ok: false, error: "ID no válido" };
  const { error } = await supabaseAdmin()
    .from("transactions")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

// --- Gastos / ingresos fijos (reglas recurrentes) --------------------------

const recurringSchema = z.object({
  type: z.enum(["expense", "income"]),
  amount: z.coerce.number().positive("El importe debe ser mayor que 0"),
  category: z.string().trim().min(1).max(60).nullable().optional(),
  description: z.string().trim().min(1, "El concepto es obligatorio").max(120, "El concepto no puede superar los 120 caracteres"),
  day_of_month: z.coerce.number().int().min(1, "El día debe estar entre 1 y 31").max(31, "El día debe estar entre 1 y 31"),
  active: z.boolean().optional(),
});

export async function createRecurring(input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = recurringSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const d = parsed.data;
  const { error } = await supabaseAdmin().from("recurring_rules").insert({
    user_id: userId,
    type: d.type,
    amount: d.amount,
    category: d.type === "income" ? d.category ?? null : d.category ?? "otros",
    description: d.description,
    day_of_month: d.day_of_month,
    active: true,
  });
  if (error) return { ok: false, error: error.message };
  // Contabiliza ya el movimiento fijo de este mes.
  await materializeRecurring(userId).catch(() => {});
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

export async function updateRecurring(id: string, input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = recurringSchema.partial().safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const d = parsed.data;
  const patch: Record<string, unknown> = {};
  if (d.type !== undefined) patch.type = d.type;
  if (d.amount !== undefined) patch.amount = d.amount;
  if (d.description !== undefined) patch.description = d.description;
  if (d.day_of_month !== undefined) patch.day_of_month = d.day_of_month;
  if (d.active !== undefined) patch.active = d.active;
  if (d.category !== undefined) patch.category = d.category;
  const { error } = await supabaseAdmin()
    .from("recurring_rules")
    .update(patch)
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };

  // Reconcilia el mes en curso: borra la transacción generada y la regenera
  // con los nuevos valores (o la deja fuera si se pausó / pasó a ingreso).
  const { start, end } = currentMonthRange();
  await supabaseAdmin()
    .from("transactions")
    .delete()
    .eq("user_id", userId)
    .eq("recurring_rule_id", id)
    .gte("occurred_at", start)
    .lte("occurred_at", end);
  await supabaseAdmin()
    .from("recurring_rules")
    .update({ last_generated_month: null })
    .eq("id", id)
    .eq("user_id", userId);
  await materializeRecurring(userId).catch(() => {});

  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

export async function deleteRecurring(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  // Quita también el gasto generado de este mes para que el total baje.
  const { start, end } = currentMonthRange();
  await supabaseAdmin()
    .from("transactions")
    .delete()
    .eq("user_id", userId)
    .eq("recurring_rule_id", id)
    .gte("occurred_at", start)
    .lte("occurred_at", end);

  const { error } = await supabaseAdmin()
    .from("recurring_rules")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

// --- Categorías personalizadas ----------------------------------------------
// Las 10 categorías por defecto son fijas (en el código); estas son las que
// cada usuario puede añadir/editar/borrar además de esas. Ver getCategories().

const categorySchema = z.object({
  label: z.string().trim().min(1, "El nombre es obligatorio").max(40, "El nombre no puede superar los 40 caracteres"),
  icon: z.string().trim().min(1).max(40),
});

export async function createCategory(input: unknown): Promise<ActionResult & { id?: string }> {
  const userId = await requireUserId();
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const { count } = await supabaseAdmin()
    .from("categories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  const { data, error } = await supabaseAdmin()
    .from("categories")
    .insert({
      user_id: userId,
      label: parsed.data.label,
      icon: parsed.data.icon,
      sort_order: count ?? 0,
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true, id: data.id };
}

export async function updateCategory(id: string, input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const { error } = await supabaseAdmin()
    .from("categories")
    .update({ label: parsed.data.label, icon: parsed.data.icon })
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

/**
 * Borra una categoría personalizada. Los gastos ya guardados con esa
 * categoría no se reasignan: simplemente dejan de reconocerse y se
 * muestran como "Otros" (mismo fallback que ya usa getCategory()).
 */
export async function deleteCategory(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const { error } = await supabaseAdmin()
    .from("categories")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

// --- Límites ---------------------------------------------------------------

export async function setGlobalBudget(amount: number): Promise<ActionResult> {
  const userId = await requireUserId();
  const value = Number(amount);
  if (!(value >= 0)) return { ok: false, error: "Importe no válido" };
  const { error } = await supabaseAdmin()
    .from("profiles")
    .update({ monthly_budget: value })
    .eq("id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

export async function upsertCategoryLimit(
  category: string,
  amount: number,
): Promise<ActionResult> {
  const userId = await requireUserId();
  const categories = await getCategories(userId);
  if (!categories.some((c) => c.key === category)) {
    return { ok: false, error: "Categoría no válida" };
  }
  const value = Number(amount);
  if (!(value >= 0)) return { ok: false, error: "Importe no válido" };
  const { error } = await supabaseAdmin()
    .from("category_budgets")
    .upsert(
      { user_id: userId, category, monthly_limit: value },
      { onConflict: "user_id,category" },
    );
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/limites");
  return { ok: true };
}

export async function deleteCategoryLimit(category: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const { error } = await supabaseAdmin()
    .from("category_budgets")
    .delete()
    .eq("user_id", userId)
    .eq("category", category);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/limites");
  return { ok: true };
}

// --- Ahorro mensual por categorías -----------------------------------------

const savingsCategorySchema = z.object({
  name: z.string().trim().min(1, "El nombre es obligatorio").max(60),
  monthly_plan: z.coerce.number().min(0, "No puede ser negativo"),
  target_amount: z.coerce.number().min(0, "No puede ser negativo").nullable().optional(),
  target_date: z.string().nullable().optional(),
});

/** Crea una categoría de ahorro. */
export async function createSavingsCategory(input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = savingsCategorySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const limit = await assertUnderLimit(userId, "ahorro");
  if (!limit.ok) return { ok: false, error: limit.error, upgradeRequired: true };
  const d = parsed.data;
  // Coloca la nueva al final.
  const { data: last } = await supabaseAdmin()
    .from("savings_categories")
    .select("sort_order")
    .eq("user_id", userId)
    .order("sort_order", { ascending: false })
    .limit(1);
  const sort_order = (last?.[0]?.sort_order ?? -1) + 1;
  const { error } = await supabaseAdmin().from("savings_categories").insert({
    user_id: userId,
    name: d.name,
    monthly_plan: d.monthly_plan,
    target_amount: d.target_amount ?? null,
    target_date: d.target_date ?? null,
    sort_order,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

/** Edita una categoría de ahorro (nombre, plan mensual u objetivo por plazo). */
export async function updateSavingsCategory(id: string, input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = savingsCategorySchema.partial().safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const d = parsed.data;
  const patch: Record<string, unknown> = {};
  if (d.name !== undefined) patch.name = d.name;
  if (d.monthly_plan !== undefined) patch.monthly_plan = d.monthly_plan;
  if (d.target_amount !== undefined) patch.target_amount = d.target_amount;
  if (d.target_date !== undefined) patch.target_date = d.target_date;
  const { error } = await supabaseAdmin()
    .from("savings_categories")
    .update(patch)
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

/** Elimina una categoría de ahorro (y sus aportes, por cascada). */
export async function deleteSavingsCategory(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!id) return { ok: false, error: "ID no válido" };
  const { error } = await supabaseAdmin()
    .from("savings_categories")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

/** Añade un aporte/ajuste manual de ahorro a una categoría (mes en curso por defecto). */
export async function addSavingsEntry(input: {
  category_id: string;
  amount: number;
  month?: string;
  note?: string;
}): Promise<ActionResult> {
  const userId = await requireUserId();
  const amount = Number(input.amount);
  if (!amount || Number.isNaN(amount)) return { ok: false, error: "Importe no válido" };
  if (!input.category_id) return { ok: false, error: "Selecciona una categoría" };
  const month = input.month?.match(/^\d{4}-\d{2}$/) ? input.month : monthKey(new Date());

  // Verifica que la categoría es del usuario.
  const { data: cat } = await supabaseAdmin()
    .from("savings_categories")
    .select("id")
    .eq("id", input.category_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!cat) return { ok: false, error: "Categoría no encontrada" };

  const { error } = await supabaseAdmin().from("savings_entries").insert({
    user_id: userId,
    category_id: input.category_id,
    amount,
    month,
    source: "manual",
    note: input.note || null,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

/** Elimina un aporte de ahorro concreto. */
export async function deleteSavingsEntry(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!id) return { ok: false, error: "ID no válido" };
  const { error } = await supabaseAdmin()
    .from("savings_entries")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

// --- Vacaciones ------------------------------------------------------------

export async function startVacation(input: {
  name: string;
  budget: number;
  start_date?: string;
  end_date?: string;
}): Promise<ActionResult> {
  const userId = await requireUserId();
  const name = input.name?.trim();
  if (!name) return { ok: false, error: "El nombre es obligatorio" };
  const budget = Number(input.budget) || 0;
  if (!(budget >= 0)) return { ok: false, error: "El presupuesto no puede ser negativo" };
  const limit = await assertUnderLimit(userId, "vacaciones");
  if (!limit.ok) return { ok: false, error: limit.error, upgradeRequired: true };
  const { error } = await supabaseAdmin().from("vacation_periods").insert({
    user_id: userId,
    name,
    budget,
    start_date: input.start_date || new Date().toISOString().slice(0, 10),
    end_date: input.end_date || null,
    status: "active",
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/vacaciones");
  return { ok: true };
}

/**
 * Vincula (o desvincula, con grupoId=null) un viaje a un grupo de "En
 * conjunto", para poder ver quién debe a quién en la pestaña Saldos.
 */
export async function linkVacationGrupo(vacationId: string, grupoId: string | null): Promise<ActionResult> {
  const userId = await requireUserId();
  const admin = supabaseAdmin();

  const { data: vac } = await admin
    .from("vacation_periods")
    .select("id")
    .eq("id", vacationId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!vac) return { ok: false, error: "Proyecto de vacaciones no encontrado" };

  if (grupoId) {
    const { data: miembro } = await admin
      .from("grupo_miembros")
      .select("id")
      .eq("grupo_id", grupoId)
      .eq("user_id", userId)
      .eq("status", "accepted")
      .maybeSingle();
    if (!miembro) return { ok: false, error: "No eres miembro de ese grupo" };
  }

  const { error } = await admin
    .from("vacation_periods")
    .update({ grupo_id: grupoId })
    .eq("id", vacationId)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/vacaciones");
  return { ok: true };
}

/** Añade un gasto interno a un proyecto de vacaciones (no cuenta en la
 *  contabilidad general hasta que se cierra el viaje). */
const vacExpenseSchema = z.object({
  vacation_id: z.string().uuid(),
  concepto: z.string().trim().min(1, "El concepto es obligatorio").max(120),
  amount: z.coerce.number().positive("El importe debe ser mayor que 0"),
  occurred_at: z.string().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  notas: z.string().trim().max(280).optional(),
});

export async function addVacationExpense(input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = vacExpenseSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  const d = parsed.data;

  // Verifica que el viaje pertenece al usuario y está activo.
  const { data: vac } = await supabaseAdmin()
    .from("vacation_periods")
    .select("id, status")
    .eq("id", d.vacation_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!vac) return { ok: false, error: "Proyecto de vacaciones no encontrado" };
  if (vac.status !== "active") return { ok: false, error: "El viaje ya está cerrado" };

  const { error } = await supabaseAdmin().from("transactions").insert({
    user_id: userId,
    type: "expense",
    amount: d.amount,
    category: d.category ?? null,
    merchant: d.concepto,
    description: d.notas || null,
    occurred_at: d.occurred_at || new Date().toISOString().slice(0, 10),
    source: "manual",
    vacation_id: d.vacation_id,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/vacaciones");
  return { ok: true };
}

export async function closeVacation(id: string): Promise<ActionResult> {
  const userId = await requireUserId();

  const { data: vac } = await supabaseAdmin()
    .from("vacation_periods")
    .select("id, name, status, grupo_id")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!vac) return { ok: false, error: "Proyecto de vacaciones no encontrado" };
  if (vac.status !== "active") return { ok: false, error: "El viaje ya está cerrado" };

  // Si el viaje tiene un grupo vinculado, guarda una foto de cómo quedaron
  // los saldos en el momento de cerrar (el grupo en sí sigue vivo e
  // independiente del viaje, así que sus saldos podrían seguir cambiando).
  let grupoSnapshot: { grupo_name: string; balances: unknown[] } | null = null;
  if (vac.grupo_id) {
    const gruposData = await getGrupos(userId);
    const grupo = gruposData.grupos.find((g) => g.id === vac.grupo_id);
    if (grupo) grupoSnapshot = { grupo_name: grupo.name, balances: grupo.balances };
  }

  const { data: vtx } = await supabaseAdmin()
    .from("transactions")
    .select("amount, type")
    .eq("user_id", userId)
    .eq("vacation_id", id);
  const rows = (vtx as { amount: number; type: string }[]) ?? [];
  const expenses = rows.filter((r) => r.type === "expense");
  const spent = expenses.reduce((a, r) => a + Number(r.amount), 0);
  const today = new Date().toISOString().slice(0, 10);

  // Añade el TOTAL como un único movimiento general con etiqueta "Vacaciones"
  // (vacation_id null → sí cuenta en la contabilidad general).
  if (spent > 0) {
    const { error: txErr } = await supabaseAdmin().from("transactions").insert({
      user_id: userId,
      type: "expense",
      amount: spent,
      category: "vacaciones",
      merchant: `Vacaciones · ${vac.name}`,
      description: `Total del viaje "${vac.name}" (${expenses.length} gastos)`,
      occurred_at: today,
      source: "manual",
      vacation_id: null,
    });
    if (txErr) return { ok: false, error: txErr.message };
  }

  const summary = { spent, count: expenses.length, closed_at: new Date().toISOString(), grupo_snapshot: grupoSnapshot };
  const { error } = await supabaseAdmin()
    .from("vacation_periods")
    .update({ status: "closed", end_date: today, summary })
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

export async function deleteVacationExpense(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const { error } = await supabaseAdmin()
    .from("transactions")
    .delete()
    .eq("id", id)
    .eq("user_id", userId)
    .not("vacation_id", "is", null);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/vacaciones");
  return { ok: true };
}

const updateVacExpenseSchema = z.object({
  concepto: z.string().trim().min(1, "El concepto es obligatorio").max(120),
  amount: z.coerce.number().positive("El importe debe ser mayor que 0"),
  occurred_at: z.string().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  notas: z.string().trim().max(280).optional(),
});

export async function updateVacationExpense(id: string, input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = updateVacExpenseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  const d = parsed.data;
  const { error } = await supabaseAdmin()
    .from("transactions")
    .update({
      merchant: d.concepto,
      amount: d.amount,
      occurred_at: d.occurred_at,
      category: d.category ?? null,
      description: d.notas || null,
    })
    .eq("id", id)
    .eq("user_id", userId)
    .not("vacation_id", "is", null);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/vacaciones");
  return { ok: true };
}

export async function renameVacation(id: string, name: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 80) return { ok: false, error: "Nombre inválido" };
  const { error } = await supabaseAdmin()
    .from("vacation_periods")
    .update({ name: trimmed })
    .eq("id", id)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/vacaciones");
  return { ok: true };
}

// ─── Grupos (gastos compartidos) ─────────────────────────────────────────────

async function notifyGrupoInvite(params: {
  grupoId: string;
  inviterId: string;
  targetUserId: string;
  targetEmail: string;
  hasAccount: boolean;
}): Promise<void> {
  const admin = supabaseAdmin();
  const [{ data: grupo }, { data: inviter }, { data: targetProfile }] = await Promise.all([
    admin.from("grupos").select("name").eq("id", params.grupoId).maybeSingle(),
    admin.from("profiles").select("display_name").eq("id", params.inviterId).maybeSingle(),
    admin.from("profiles").select("notification_prefs").eq("id", params.targetUserId).maybeSingle(),
  ]);

  if (targetProfile?.notification_prefs?.grupo_invite === false) return;

  const link = params.hasAccount
    ? `${process.env.NEXTAUTH_URL}/dashboard/juntos`
    : `${process.env.NEXTAUTH_URL}/login?tab=register&callbackUrl=%2Fdashboard%2Fjuntos&email=${encodeURIComponent(params.targetEmail)}`;

  await sendEmail({
    to: params.targetEmail,
    subject: "Te han invitado a un grupo en Nexo",
    html: grupoInviteEmail({
      grupoName: grupo?.name ?? "un grupo",
      inviterName: inviter?.display_name ?? "Alguien",
      link,
      needsAccount: !params.hasAccount,
    }),
  });

  if (params.hasAccount) {
    await sendPushNotification(params.targetUserId, {
      title: "Nueva invitación a un grupo",
      body: `${inviter?.display_name ?? "Alguien"} te invitó a "${grupo?.name ?? "un grupo"}"`,
      data: { type: "grupo_invite", grupoId: params.grupoId },
    });
  }
}

async function notifyGrupoGasto(params: {
  grupoId: string;
  actorId: string;
  paidBy: string;
  description: string;
  amount: number;
  partes: { user_id: string; amount: number }[];
}): Promise<void> {
  const recipients = params.partes.filter((p) => p.user_id !== params.actorId);
  if (recipients.length === 0) return;

  const admin = supabaseAdmin();
  const recipientIds = recipients.map((p) => p.user_id);
  const [{ data: grupo }, { data: payerProfile }, { data: users }, { data: profiles }] = await Promise.all([
    admin.from("grupos").select("name").eq("id", params.grupoId).maybeSingle(),
    admin.from("profiles").select("display_name").eq("id", params.paidBy).maybeSingle(),
    admin.schema("next_auth").from("users").select("id, email").in("id", recipientIds),
    admin.from("profiles").select("id, notification_prefs").in("id", recipientIds),
  ]);

  const emailById = new Map((users ?? []).map((u) => [u.id, u.email]));
  const prefsById = new Map((profiles ?? []).map((p) => [p.id, p.notification_prefs]));

  await Promise.all(
    recipients.map(async (p) => {
      if (prefsById.get(p.user_id)?.grupo_gasto === false) return;
      const email = emailById.get(p.user_id);
      if (email) {
        await sendEmail({
          to: email,
          subject: "Nuevo gasto compartido en Nexo",
          html: grupoGastoEmail({
            grupoName: grupo?.name ?? "tu grupo",
            payerName: payerProfile?.display_name ?? "Alguien",
            description: params.description,
            amount: params.amount,
            share: p.amount,
            link: `${process.env.NEXTAUTH_URL}/dashboard/juntos`,
          }),
        });
      }
      await sendPushNotification(p.user_id, {
        title: "Nuevo gasto compartido",
        body: `${payerProfile?.display_name ?? "Alguien"} añadió "${params.description}" en ${grupo?.name ?? "tu grupo"}`,
        data: { type: "grupo_gasto", grupoId: params.grupoId },
      });
    }),
  );
}

export async function renameGrupo(grupoId: string, name: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 80) return { ok: false, error: "Nombre inválido" };
  const { error } = await supabaseAdmin()
    .from("grupos")
    .update({ name: trimmed })
    .eq("id", grupoId)
    .eq("created_by", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

const fondoComunSchema = z.object({
  fondoComun: z.boolean(),
  fondoComunTotal: z.coerce.number().positive().nullable().optional(),
});

/** Activa/desactiva el fondo común de un grupo y fija (opcionalmente) su importe total. */
export async function updateGrupoFondoComun(grupoId: string, input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = fondoComunSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  const d = parsed.data;
  const { error } = await supabaseAdmin()
    .from("grupos")
    .update({
      fondo_comun: d.fondoComun,
      fondo_comun_total: d.fondoComun ? d.fondoComunTotal ?? null : null,
    })
    .eq("id", grupoId)
    .eq("created_by", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

export async function createGrupo(
  name: string,
  opts?: { fondoComun?: boolean; fondoComunTotal?: number | null },
): Promise<ActionResult & { id?: string }> {
  const userId = await requireUserId();
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 80) return { ok: false, error: "Nombre inválido" };
  const limit = await assertUnderLimit(userId, "grupos");
  if (!limit.ok) return { ok: false, error: limit.error, upgradeRequired: true };

  const { data: grupo, error: e1 } = await supabaseAdmin()
    .from("grupos")
    .insert({
      name: trimmed,
      created_by: userId,
      fondo_comun: opts?.fondoComun ?? false,
      fondo_comun_total: opts?.fondoComun && opts.fondoComunTotal ? opts.fondoComunTotal : null,
    })
    .select("id")
    .single();
  if (e1 || !grupo) return { ok: false, error: e1?.message ?? "Error al crear el grupo" };

  const { error: e2 } = await supabaseAdmin().from("grupo_miembros").insert({
    grupo_id: grupo.id,
    user_id: userId,
    invited_by: userId,
    status: "accepted",
  });
  if (e2) return { ok: false, error: e2.message };

  revalidatePath("/dashboard/juntos");
  return { ok: true, id: grupo.id };
}

export async function deleteGrupo(grupoId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const { error } = await supabaseAdmin()
    .from("grupos")
    .delete()
    .eq("id", grupoId)
    .eq("created_by", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

export async function leaveGrupo(grupoId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const { error } = await supabaseAdmin()
    .from("grupo_miembros")
    .delete()
    .eq("grupo_id", grupoId)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

export async function inviteGrupoMember(grupoId: string, email: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const normalizedEmail = email.trim().toLowerCase();

  // Verificar que el invitante es miembro aceptado
  const { data: self } = await supabaseAdmin()
    .from("grupo_miembros")
    .select("id")
    .eq("grupo_id", grupoId)
    .eq("user_id", userId)
    .eq("status", "accepted")
    .maybeSingle();
  if (!self) return { ok: false, error: "No eres miembro de este grupo" };

  const admin = supabaseAdmin();

  // Buscar al usuario por email en next_auth.users
  let { data: targetUser } = await admin
    .schema("next_auth")
    .from("users")
    .select("id, password")
    .eq("email", normalizedEmail)
    .maybeSingle();

  // No tiene cuenta todavía: se crea un registro "fantasma" (solo email, sin
  // contraseña) para poder enlazarlo a la invitación. Al registrarse con ese
  // mismo email, /api/register completa esa cuenta en vez de crear otra.
  const hasAccount = !!targetUser?.password;
  if (!targetUser) {
    const { data: created, error: createErr } = await admin
      .schema("next_auth")
      .from("users")
      .insert({ email: normalizedEmail })
      .select("id, password")
      .single();
    if (createErr) {
      // Carrera con otra invitación simultánea al mismo email: reintenta la búsqueda.
      const { data: existing } = await admin
        .schema("next_auth")
        .from("users")
        .select("id, password")
        .eq("email", normalizedEmail)
        .maybeSingle();
      if (!existing) return { ok: false, error: "No se pudo crear la invitación" };
      targetUser = existing;
    } else {
      targetUser = created;
    }
  }
  if (targetUser.id === userId) return { ok: false, error: "No puedes invitarte a ti mismo" };

  const { error } = await admin.from("grupo_miembros").insert({
    grupo_id: grupoId,
    user_id: targetUser.id,
    invited_by: userId,
    status: "pending",
  });
  if (error) {
    if (error.code === "23505") return { ok: false, error: "Ese usuario ya es miembro del grupo" };
    return { ok: false, error: error.message };
  }

  await notifyGrupoInvite({
    grupoId,
    inviterId: userId,
    targetUserId: targetUser.id,
    targetEmail: normalizedEmail,
    hasAccount,
  });

  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

export async function respondToGrupoInvite(grupoId: string, accept: boolean): Promise<ActionResult> {
  const userId = await requireUserId();
  const status = accept ? "accepted" : "rejected";
  const { error } = await supabaseAdmin()
    .from("grupo_miembros")
    .update({ status })
    .eq("grupo_id", grupoId)
    .eq("user_id", userId)
    .eq("status", "pending");
  if (error) return { ok: false, error: error.message };
  if (accept) await includeMemberInExistingGastos(grupoId, userId);
  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

/**
 * Al aceptar una invitación, suma a quien se une como participante de los
 * gastos ya creados en el grupo (p. ej. si se añadió un gasto antes de
 * invitarla) y recalcula el reparto a partes iguales. No toca gastos que ya
 * tengan alguna parte saldada, para no reabrir una deuda ya cerrada.
 */
async function includeMemberInExistingGastos(grupoId: string, newUserId: string) {
  const admin = supabaseAdmin();
  const { data: gastos } = await admin.from("grupo_gastos").select("id, amount").eq("grupo_id", grupoId);
  if (!gastos || gastos.length === 0) return;

  const gastoIds = gastos.map((g) => g.id);
  const { data: partes } = await admin
    .from("grupo_gasto_partes")
    .select("id, gasto_id, user_id, amount, settled")
    .in("gasto_id", gastoIds);

  for (const gasto of gastos) {
    const gastoPartes = (partes ?? []).filter((p) => p.gasto_id === gasto.id);
    if (gastoPartes.length === 0) continue;
    if (gastoPartes.some((p) => p.user_id === newUserId)) continue;
    if (gastoPartes.some((p) => p.settled)) continue;

    const participantCount = gastoPartes.length + 1;
    const share = Math.round((gasto.amount / participantCount) * 100) / 100;
    const newUserShare = Math.round((gasto.amount - share * (participantCount - 1)) * 100) / 100;

    await Promise.all(
      gastoPartes.map((p) => admin.from("grupo_gasto_partes").update({ amount: share }).eq("id", p.id)),
    );
    await admin.from("grupo_gasto_partes").insert({
      gasto_id: gasto.id,
      user_id: newUserId,
      amount: newUserShare,
    });
  }
}

const grupoGastoBaseSchema = z.object({
  grupoId: z.string().uuid(),
  description: z.string().trim().min(1, "La descripción es obligatoria").max(120),
  amount: z.coerce.number().positive("El importe debe ser mayor que 0"),
  occurredAt: z.string().optional(),
  paidBy: z.string().uuid(),
  tipo: z.enum(["repartido", "bote"]).default("repartido"),
  participantIds: z.array(z.string().uuid()).default([]),
});

function requiresParticipants(d: { tipo: string; participantIds: unknown[] }) {
  return d.tipo === "bote" || d.participantIds.length > 0;
}

const grupoGastoSchema = grupoGastoBaseSchema.refine(requiresParticipants, {
  message: "Debe haber al menos un participante",
  path: ["participantIds"],
});

export async function addGrupoGasto(input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = grupoGastoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  const d = parsed.data;

  // Verificar que el usuario es miembro aceptado
  const { data: self } = await supabaseAdmin()
    .from("grupo_miembros")
    .select("id")
    .eq("grupo_id", d.grupoId)
    .eq("user_id", userId)
    .eq("status", "accepted")
    .maybeSingle();
  if (!self) return { ok: false, error: "No eres miembro de este grupo" };

  const { data: gasto, error: e1 } = await supabaseAdmin()
    .from("grupo_gastos")
    .insert({
      grupo_id: d.grupoId,
      paid_by: d.paidBy,
      description: d.description,
      amount: d.amount,
      occurred_at: d.occurredAt || new Date().toISOString().slice(0, 10),
      tipo: d.tipo,
    })
    .select("id")
    .single();
  if (e1 || !gasto) return { ok: false, error: e1?.message ?? "Error al crear el gasto" };

  // Un gasto "del bote" ya está cubierto por un fondo común: no se reparte
  // entre participantes ni genera deuda.
  let partes: { gasto_id: string; user_id: string; amount: number }[] = [];
  if (d.tipo === "repartido") {
    const partePorPersona = Math.round((d.amount / d.participantIds.length) * 100) / 100;
    partes = d.participantIds.map((pid, i) => ({
      gasto_id: gasto.id,
      user_id: pid,
      // El último participante absorbe el redondeo
      amount: i === d.participantIds.length - 1
        ? Math.round((d.amount - partePorPersona * (d.participantIds.length - 1)) * 100) / 100
        : partePorPersona,
    }));

    const { error: e2 } = await supabaseAdmin().from("grupo_gasto_partes").insert(partes);
    if (e2) return { ok: false, error: e2.message };
  }

  await notifyGrupoGasto({
    grupoId: d.grupoId,
    actorId: userId,
    paidBy: d.paidBy,
    description: d.description,
    amount: d.amount,
    partes,
  });

  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

const updateGrupoGastoSchema = grupoGastoBaseSchema.extend({
  gastoId: z.string().uuid(),
}).refine(requiresParticipants, {
  message: "Debe haber al menos un participante",
  path: ["participantIds"],
});

export async function updateGrupoGasto(input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = updateGrupoGastoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  const d = parsed.data;

  // Solo quien pagó el gasto puede editarlo (mismo criterio que borrar).
  const { data: updated, error: e1 } = await supabaseAdmin()
    .from("grupo_gastos")
    .update({
      description: d.description,
      amount: d.amount,
      occurred_at: d.occurredAt || new Date().toISOString().slice(0, 10),
      paid_by: d.paidBy,
      tipo: d.tipo,
    })
    .eq("id", d.gastoId)
    .eq("paid_by", userId)
    .select("id")
    .single();
  if (e1 || !updated) return { ok: false, error: e1?.message ?? "No tienes permiso para editar este gasto" };

  // El reparto puede haber cambiado (importe, participantes o tipo): se
  // recalcula desde cero igual que al crear el gasto.
  const { error: eDel } = await supabaseAdmin().from("grupo_gasto_partes").delete().eq("gasto_id", d.gastoId);
  if (eDel) return { ok: false, error: eDel.message };

  if (d.tipo === "repartido") {
    const partePorPersona = Math.round((d.amount / d.participantIds.length) * 100) / 100;
    const partes = d.participantIds.map((pid, i) => ({
      gasto_id: d.gastoId,
      user_id: pid,
      amount: i === d.participantIds.length - 1
        ? Math.round((d.amount - partePorPersona * (d.participantIds.length - 1)) * 100) / 100
        : partePorPersona,
    }));
    const { error: e2 } = await supabaseAdmin().from("grupo_gasto_partes").insert(partes);
    if (e2) return { ok: false, error: e2.message };
  }

  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

export async function deleteGrupoGasto(gastoId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const { error } = await supabaseAdmin()
    .from("grupo_gastos")
    .delete()
    .eq("id", gastoId)
    .eq("paid_by", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

const grupoAportacionSchema = z.object({
  grupoId: z.string().uuid(),
  amount: z.coerce.number().positive("El importe debe ser mayor que 0"),
  description: z.string().trim().max(120).optional(),
  occurredAt: z.string().optional(),
});

/** Registra una aportación propia al fondo común de un grupo. */
export async function addGrupoAportacion(input: unknown): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = grupoAportacionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  const d = parsed.data;

  const { data: self } = await supabaseAdmin()
    .from("grupo_miembros")
    .select("id")
    .eq("grupo_id", d.grupoId)
    .eq("user_id", userId)
    .eq("status", "accepted")
    .maybeSingle();
  if (!self) return { ok: false, error: "No eres miembro de este grupo" };

  const { error } = await supabaseAdmin().from("grupo_aportaciones").insert({
    grupo_id: d.grupoId,
    user_id: userId,
    description: d.description || null,
    amount: d.amount,
    occurred_at: d.occurredAt || new Date().toISOString().slice(0, 10),
  });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

export async function deleteGrupoAportacion(aportacionId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const { error } = await supabaseAdmin()
    .from("grupo_aportaciones")
    .delete()
    .eq("id", aportacionId)
    .eq("user_id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dashboard/juntos");
  return { ok: true };
}

/**
 * Salda un balance ya simplificado por debt-simplify (ver lib/data/queries.ts).
 * Ese balance puede no corresponder a ninguna deuda directa real entre estas
 * dos personas (p.ej. en un ciclo A→B→C→A), así que en vez de intentar
 * marcar partes de gastos concretos como saldadas, se registra el pago en
 * `grupo_settlements`: un ledger que se resta al recalcular los netos.
 */
export async function settleWithMember(grupoId: string, otherUserId: string, net: number): Promise<ActionResult> {
  const userId = await requireUserId();
  const supabase = supabaseAdmin();

  const amount = Math.round(Math.abs(net) * 100) / 100;
  if (!(amount > 0)) return { ok: true };

  // net > 0 en mi vista = "me deben" -> me paga otherUserId. net < 0 = "le debo" -> pago yo.
  const fromUser = net > 0 ? otherUserId : userId;
  const toUser = net > 0 ? userId : otherUserId;

  const { error } = await supabase
    .from("grupo_settlements")
    .insert({ grupo_id: grupoId, from_user: fromUser, to_user: toUser, amount });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/dashboard/juntos");
  return { ok: true };
}
