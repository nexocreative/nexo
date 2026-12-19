import "server-only";
import { startOfMonth, endOfMonth, subMonths } from "date-fns";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getServerAuthSession } from "@/lib/auth";
import type {
  Transaction,
  RecurringRule,
  CategoryBudget,
  SavingsCategory,
  SavingsEntry,
  VacationPeriod,
  Profile,
  GruposData,
  GrupoConDetalle,
  GrupoGasto,
  GrupoMiembro,
  GrupoBalance,
  GrupoInvite,
  GrupoAportacion,
  AppNotification,
  CustomCategory,
} from "@/types/database";
import {
  CATEGORIES,
  getCategory,
  budgetState,
  chartColor,
  type CategoryDef,
  type BudgetState,
} from "@/lib/constants";
import { monthShort, monthKey } from "@/lib/format";
import { FREE_LIMITS, PLUS_HISTORY_MONTHS, type Plan } from "@/lib/billing";
import { simplifyDebts } from "@/lib/debt-simplify";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export async function requireUserId(): Promise<string> {
  const session = await getServerAuthSession();
  const id = session?.user?.id;
  if (!id) throw new Error("No autenticado");
  return id;
}

function isoDate(d: Date): string {
  // Componentes locales (no UTC) para no desplazar el límite de mes.
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function sum(rows: { amount: number }[]): number {
  return rows.reduce((acc, r) => acc + Number(r.amount), 0);
}

export type TxView = Transaction & { cat: CategoryDef };

function withCategory(t: Transaction, categories: CategoryDef[]): TxView {
  return { ...t, cat: getCategory(t.category, categories) };
}

// ---------------------------------------------------------------------------
// Categorías (por defecto + personalizadas del usuario)
// ---------------------------------------------------------------------------

/**
 * Las 10 categorías por defecto (fijas, no editables) más las que el propio
 * usuario haya creado. Se usa en cualquier sitio donde antes se importaba
 * `CATEGORIES` directamente (selectores, gráficas, límites, IA...).
 */
export async function getCategories(userId: string): Promise<CategoryDef[]> {
  const { data } = await supabaseAdmin()
    .from("categories")
    .select("*")
    .eq("user_id", userId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  const custom = ((data as CustomCategory[]) ?? []).map(
    (c): CategoryDef => ({ key: c.id, label: c.label, icon: c.icon, custom: true }),
  );
  return [...CATEGORIES, ...custom];
}

// ---------------------------------------------------------------------------
// Perfil
// ---------------------------------------------------------------------------

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data } = await supabaseAdmin()
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  return (data as Profile) ?? null;
}

// ---------------------------------------------------------------------------
// Gastos fijos: materialización automática
// ---------------------------------------------------------------------------

/**
 * Garantiza que cada movimiento fijo activo (gasto o ingreso) tenga su
 * transacción del mes en curso (se contabiliza automáticamente, igual que
 * un gasto normal). Idempotente: solo crea las que falten.
 */
export async function materializeRecurring(userId: string): Promise<void> {
  const now = new Date();
  const mk = monthKey(now);

  const { data: rawRules } = await supabaseAdmin()
    .from("recurring_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("active", true);
  const rules = (rawRules as RecurringRule[]) ?? [];
  const due = rules.filter((r) => r.last_generated_month !== mk);
  if (due.length === 0) return;

  const start = isoDate(startOfMonth(now));
  const end = isoDate(endOfMonth(now));
  const dueIds = due.map((r) => r.id);
  const { data: existing } = await supabaseAdmin()
    .from("transactions")
    .select("recurring_rule_id")
    .eq("user_id", userId)
    .gte("occurred_at", start)
    .lte("occurred_at", end)
    .in("recurring_rule_id", dueIds);
  const already = new Set((existing ?? []).map((e) => e.recurring_rule_id));

  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  // Si el día configurado no existe este mes (p.ej. 31 en abril, o 29-31 en
  // febrero), se recorta al último día real del mes en curso.
  const lastDayOfMonth = endOfMonth(now).getDate();
  const toInsert = due
    .filter((r) => !already.has(r.id))
    .map((r) => ({
      user_id: userId,
      type: r.type,
      amount: r.amount,
      category: r.type === "expense" ? r.category ?? "otros" : r.category,
      description: r.description,
      merchant: r.description,
      occurred_at: `${y}-${m}-${String(Math.min(r.day_of_month, lastDayOfMonth)).padStart(2, "0")}`,
      source: "recurring" as const,
      recurring_rule_id: r.id,
    }));
  if (toInsert.length > 0) {
    await supabaseAdmin().from("transactions").insert(toInsert);
  }
  await supabaseAdmin()
    .from("recurring_rules")
    .update({ last_generated_month: mk })
    .in("id", dueIds);
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export interface RecentItem {
  id: string;
  type: "income" | "expense" | "savings";
  title: string;
  subtitle: string;
  amount: number; // siempre positivo
  date: string; // ISO date
  categoryKey: string | null; // para el icono de categoría (gastos)
}

export interface DashboardData {
  monthIncome: number;
  monthExpense: number;
  monthBalance: number;
  savingsRate: number; // 0..100
  monthlyBudget: number | null;
  budgetSpentPct: number; // 0..100
  budgetState: BudgetState;
  topAlert: { cat: CategoryDef; spent: number; limit: number; pct: number } | null;
  recent: RecentItem[];
  bars: { month: string; income: number; expense: number }[];
  savings: { thisMonth: number; monthlyPlan: number; total: number };
}

export async function getDashboard(userId: string): Promise<DashboardData> {
  const now = new Date();
  const start = isoDate(startOfMonth(now));
  const end = isoDate(endOfMonth(now));
  const barsFrom = isoDate(startOfMonth(subMonths(now, 5)));

  const [{ data: monthTx }, { data: recentTx }, profile, { data: budgets }, { data: barsTx }, { data: savingsEntries }, { data: savingsCats }, categories] =
    await Promise.all([
      supabaseAdmin()
        .from("transactions")
        .select("*")
        .eq("user_id", userId)
        .is("vacation_id", null)
        .gte("occurred_at", start)
        .lte("occurred_at", end),
      supabaseAdmin()
        .from("transactions")
        .select("*")
        .eq("user_id", userId)
        .is("vacation_id", null)
        .order("occurred_at", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(5),
      getProfile(userId),
      supabaseAdmin().from("category_budgets").select("*").eq("user_id", userId),
      supabaseAdmin()
        .from("transactions")
        .select("*")
        .eq("user_id", userId)
        .is("vacation_id", null)
        .gte("occurred_at", barsFrom),
      supabaseAdmin().from("savings_entries").select("*").eq("user_id", userId),
      supabaseAdmin().from("savings_categories").select("id, name, monthly_plan").eq("user_id", userId),
      getCategories(userId),
    ]);

  // Ahorro: total del mes en curso, plan mensual y acumulado histórico.
  const mk = monthKey(now);
  const sCatsArr = (savingsCats as { id: string; name: string; monthly_plan: number }[]) ?? [];
  const sCatName = new Map(sCatsArr.map((c) => [c.id, c.name]));
  const sEntries = (savingsEntries as SavingsEntry[]) ?? [];
  const monthSavings = sum(sEntries.filter((e) => e.month === mk));
  const savings = {
    thisMonth: monthSavings,
    monthlyPlan: sCatsArr.reduce((a, c) => a + Number(c.monthly_plan), 0),
    total: sum(sEntries),
  };

  // Barras ingresos vs gastos de los últimos 6 meses.
  const barsAll = (barsTx as Transaction[]) ?? [];
  const bars = Array.from({ length: 6 }, (_, i) => {
    const d = subMonths(startOfMonth(now), 5 - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const inM = barsAll.filter((t) => t.occurred_at.slice(0, 7) === key);
    return {
      month: monthShort(d),
      income: sum(inM.filter((t) => t.type === "income")),
      expense: sum(inM.filter((t) => t.type === "expense")),
    };
  });

  const tx = (monthTx as Transaction[]) ?? [];
  const expenses = tx.filter((t) => t.type === "expense");
  const incomes = tx.filter((t) => t.type === "income");
  const monthIncome = sum(incomes);
  const monthExpense = sum(expenses);
  // El ahorro del mes se aparta: balance = ingresos - gastos - ahorro.
  const monthBalance = monthIncome - monthExpense - monthSavings;
  const savingsRate =
    monthIncome > 0 ? Math.max(0, Math.round((monthSavings / monthIncome) * 100)) : 0;

  const monthlyBudget = profile?.monthly_budget ? Number(profile.monthly_budget) : null;
  const budgetSpentPct = monthlyBudget ? Math.round((monthExpense / monthlyBudget) * 100) : 0;

  // Alerta por categoría: la categoría con mayor % sobre su límite.
  const cbs = (budgets as CategoryBudget[]) ?? [];
  let topAlert: DashboardData["topAlert"] = null;
  for (const cb of cbs) {
    const spent = sum(expenses.filter((e) => e.category === cb.category));
    const limit = Number(cb.monthly_limit);
    const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
    if (pct >= 75 && (!topAlert || pct > topAlert.pct)) {
      topAlert = { cat: getCategory(cb.category, categories), spent, limit, pct };
    }
  }

  // Últimos movimientos: transacciones + aportes de ahorro, ordenados por fecha.
  const recentTxItems: RecentItem[] = ((recentTx as Transaction[]) ?? []).map((t) => withCategory(t, categories)).map((t) => ({
    id: t.id,
    type: t.type,
    title: t.merchant ?? t.description ?? t.cat.label,
    subtitle: t.type === "expense" ? t.cat.label : "Ingreso",
    amount: Number(t.amount),
    date: t.occurred_at,
    categoryKey: t.category,
  }));
  const recentSavingsItems: RecentItem[] = [...sEntries]
    .sort((a, b) => ((a.created_at ?? "") < (b.created_at ?? "") ? 1 : -1))
    .slice(0, 5)
    .map((e) => ({
      id: e.id,
      type: "savings" as const,
      title: `Ahorro · ${(e.category_id && sCatName.get(e.category_id)) || "Ahorro"}`,
      subtitle: e.source === "plan" ? "Ahorro programado" : "Ahorro",
      amount: Number(e.amount),
      // savings_entries no guarda día, solo mes ("YYYY-MM"): usar created_at
      // aquí mostraría cuándo se insertó la fila (p.ej. al registrar hoy un
      // aporte de un mes pasado), no el mes al que realmente pertenece.
      date: `${e.month}-01`,
      categoryKey: null,
    }));
  const recent = [...recentTxItems, ...recentSavingsItems]
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 5);

  return {
    monthIncome,
    monthExpense,
    monthBalance,
    savingsRate,
    monthlyBudget,
    budgetSpentPct,
    budgetState: monthlyBudget ? budgetState(monthExpense, monthlyBudget) : "ok",
    topAlert,
    recent,
    bars,
    savings,
  };
}

// ---------------------------------------------------------------------------
// Movimientos (Gastos & Ingresos + Gastos fijos)
// ---------------------------------------------------------------------------

export interface SavingsMovement {
  id: string;
  amount: number;
  categoryName: string;
  note: string | null;
  source: string; // 'plan' | 'manual'
  date: string; // ISO date (created_at)
}

export interface MovementsData {
  month: string; // "YYYY-MM"
  monthOptions: { value: string; label: string }[];
  income: number;
  expense: number;
  savings: number;
  transactions: TxView[];
  savingsMovements: SavingsMovement[];
  recurring: (RecurringRule & { cat: CategoryDef })[];
  incomeCategories: string[];
}

export async function getMovements(
  userId: string,
  opts?: { month?: string; type?: "all" | "expense" | "income"; category?: string; plan?: Plan },
): Promise<MovementsData> {
  const historyMonths = opts?.plan === "plus" ? PLUS_HISTORY_MONTHS : FREE_LIMITS.historyMonths;
  const now = new Date();
  const oldestAllowed = startOfMonth(subMonths(startOfMonth(now), historyMonths - 1));
  let monthDate = opts?.month
    ? new Date(`${opts.month}-01T00:00:00`)
    : startOfMonth(now);
  if (monthDate < oldestAllowed) monthDate = oldestAllowed;
  const start = isoDate(startOfMonth(monthDate));
  const end = isoDate(endOfMonth(monthDate));

  let query = supabaseAdmin()
    .from("transactions")
    .select("*")
    .eq("user_id", userId)
    .is("vacation_id", null)
    .gte("occurred_at", start)
    .lte("occurred_at", end)
    .order("occurred_at", { ascending: false })
    .order("created_at", { ascending: false });

  if (opts?.type && opts.type !== "all") query = query.eq("type", opts.type);
  if (opts?.category) query = query.eq("category", opts.category);

  const mk = monthKey(monthDate);
  const [{ data: tx }, { data: rules }, { data: sEntries }, { data: sCats }, { data: incomeCats }, categories] = await Promise.all([
    query,
    supabaseAdmin()
      .from("recurring_rules")
      .select("*")
      .eq("user_id", userId)
      .order("amount", { ascending: false }),
    supabaseAdmin()
      .from("savings_entries")
      .select("*")
      .eq("user_id", userId)
      .eq("month", mk)
      .order("created_at", { ascending: false }),
    supabaseAdmin().from("savings_categories").select("id, name").eq("user_id", userId),
    supabaseAdmin()
      .from("transactions")
      .select("category")
      .eq("user_id", userId)
      .eq("type", "income")
      .not("category", "is", null),
    getCategories(userId),
  ]);

  // Categorías de ingreso: por defecto + las que ya ha usado el usuario.
  const incomeCategories = Array.from(
    new Set([
      "Salario",
      "Otros",
      ...(((incomeCats as { category: string | null }[]) ?? [])
        .map((r) => r.category)
        .filter((c): c is string => !!c)),
    ]),
  );

  const transactions = ((tx as Transaction[]) ?? []).map((t) => withCategory(t, categories));
  const income = sum(transactions.filter((t) => t.type === "income"));
  const expense = sum(transactions.filter((t) => t.type === "expense"));

  // Aportes de ahorro del mes (se muestran junto al resto de movimientos).
  const catName = new Map(((sCats as { id: string; name: string }[]) ?? []).map((c) => [c.id, c.name]));
  const savingsEntries = (sEntries as SavingsEntry[]) ?? [];
  const savings = sum(savingsEntries);
  const savingsMovements: SavingsMovement[] = savingsEntries.map((e) => ({
    id: e.id,
    amount: Number(e.amount),
    categoryName: (e.category_id && catName.get(e.category_id)) || "Ahorro",
    note: e.note,
    source: e.source,
    // savings_entries no guarda día, solo mes ("YYYY-MM"): usar created_at
    // aquí mostraría cuándo se insertó la fila, no el mes al que pertenece.
    date: `${e.month}-01`,
  }));

  // Firma las rutas de los tickets guardados en Storage (bucket privado) para
  // poder mostrarlos en el detalle del movimiento.
  const receiptPaths = transactions
    .map((t) => t.receipt_url)
    .filter((u): u is string => !!u && !u.startsWith("http"));
  if (receiptPaths.length > 0) {
    const { data: signed } = await supabaseAdmin()
      .storage.from("receipts")
      .createSignedUrls(receiptPaths, 3600);
    const map = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
    for (const t of transactions) {
      if (t.receipt_url && map.has(t.receipt_url)) t.receipt_url = map.get(t.receipt_url) ?? null;
    }
  }

  const monthOptions = Array.from({ length: historyMonths }, (_, i) => {
    const d = subMonths(startOfMonth(now), i);
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return { value, label: `${monthShort(d)} ${d.getFullYear()}` };
  });

  return {
    month: `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, "0")}`,
    monthOptions,
    income,
    expense,
    savings,
    transactions,
    savingsMovements,
    recurring: ((rules as RecurringRule[]) ?? []).map((r) => ({
      ...r,
      cat: getCategory(r.category, categories),
    })),
    incomeCategories,
  };
}

// ---------------------------------------------------------------------------
// Límites y alertas
// ---------------------------------------------------------------------------

export interface LimitRow {
  cat: CategoryDef;
  limit: number;
  spent: number;
  pct: number;
  state: BudgetState;
}
export interface LimitsData {
  global: { limit: number | null; spent: number; pct: number; state: BudgetState };
  categories: LimitRow[];
  unconfigured: CategoryDef[];
}

export async function getLimits(userId: string): Promise<LimitsData> {
  const now = new Date();
  const start = isoDate(startOfMonth(now));
  const end = isoDate(endOfMonth(now));

  const [{ data: tx }, profile, { data: budgets }, allCategories] = await Promise.all([
    supabaseAdmin()
      .from("transactions")
      .select("*")
      .eq("user_id", userId)
      .eq("type", "expense")
      .is("vacation_id", null)
      .gte("occurred_at", start)
      .lte("occurred_at", end),
    getProfile(userId),
    supabaseAdmin().from("category_budgets").select("*").eq("user_id", userId),
    getCategories(userId),
  ]);

  const expenses = (tx as Transaction[]) ?? [];
  const totalSpent = sum(expenses);
  const globalLimit = profile?.monthly_budget ? Number(profile.monthly_budget) : null;

  const cbs = (budgets as CategoryBudget[]) ?? [];
  const configured = new Set(cbs.map((c) => c.category));
  const categories: LimitRow[] = cbs
    .map((cb) => {
      const spent = sum(expenses.filter((e) => e.category === cb.category));
      const limit = Number(cb.monthly_limit);
      const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
      return { cat: getCategory(cb.category, allCategories), limit, spent, pct, state: budgetState(spent, limit) };
    })
    .sort((a, b) => b.pct - a.pct);

  return {
    global: {
      limit: globalLimit,
      spent: totalSpent,
      pct: globalLimit ? Math.round((totalSpent / globalLimit) * 100) : 0,
      state: globalLimit ? budgetState(totalSpent, globalLimit) : "ok",
    },
    categories,
    unconfigured: allCategories.filter((c) => !configured.has(c.key)),
  };
}

// ---------------------------------------------------------------------------
// Gráficas
// ---------------------------------------------------------------------------

export interface ChartsData {
  bars: { month: string; income: number; expense: number }[];
  donut: { name: string; value: number; color: string }[];
  trend: { month: string; net: number }[];
  projection: { current: number; projected: number; budget: number | null };
}

export async function getCharts(userId: string, plan: Plan = "free"): Promise<ChartsData> {
  const now = new Date();
  const monthsBack = plan === "plus" ? 12 : FREE_LIMITS.historyMonths;
  const from = isoDate(startOfMonth(subMonths(now, monthsBack - 1)));

  const [{ data: tx }, profile, categories] = await Promise.all([
    supabaseAdmin()
      .from("transactions")
      .select("*")
      .eq("user_id", userId)
      .is("vacation_id", null)
      .gte("occurred_at", from),
    getProfile(userId),
    getCategories(userId),
  ]);
  const all = (tx as Transaction[]) ?? [];

  const monthBuckets: { date: Date; key: string }[] = Array.from({ length: monthsBack }, (_, i) => {
    const d = subMonths(startOfMonth(now), monthsBack - 1 - i);
    return { date: d, key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` };
  });

  const keyOf = (iso: string) => iso.slice(0, 7);

  const bars = monthBuckets.slice(Math.max(0, monthBuckets.length - 6)).map(({ date, key }) => {
    const inM = all.filter((t) => keyOf(t.occurred_at) === key);
    return {
      month: monthShort(date),
      income: sum(inM.filter((t) => t.type === "income")),
      expense: sum(inM.filter((t) => t.type === "expense")),
    };
  });

  const trend = monthBuckets.map(({ date, key }) => {
    const inM = all.filter((t) => keyOf(t.occurred_at) === key);
    return {
      month: monthShort(date),
      net: sum(inM.filter((t) => t.type === "income")) - sum(inM.filter((t) => t.type === "expense")),
    };
  });

  // Donut: gasto del mes actual por categoría
  const curKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const curExpenses = all.filter((t) => keyOf(t.occurred_at) === curKey && t.type === "expense");
  const donut = categories.map((c, i) => ({
    name: c.label,
    value: sum(curExpenses.filter((e) => e.category === c.key)),
    color: chartColor(i),
  })).filter((d) => d.value > 0);

  // Proyección fin de mes (run-rate sobre días transcurridos)
  const curExpenseTotal = sum(curExpenses);
  const dayOfMonth = now.getDate();
  const daysInMonth = endOfMonth(now).getDate();
  const projected = dayOfMonth > 0 ? Math.round((curExpenseTotal / dayOfMonth) * daysInMonth) : 0;

  return {
    bars,
    donut,
    trend,
    projection: {
      current: curExpenseTotal,
      projected,
      budget: profile?.monthly_budget ? Number(profile.monthly_budget) : null,
    },
  };
}

// ---------------------------------------------------------------------------
// Ahorro mensual por categorías
// ---------------------------------------------------------------------------

const DEFAULT_SAVINGS_CATEGORIES = ["Emergencia", "Vacaciones", "General"];

/** Crea las categorías de ahorro por defecto si el usuario aún no tiene ninguna. */
export async function ensureSavingsCategories(userId: string): Promise<void> {
  const { count } = await supabaseAdmin()
    .from("savings_categories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  if ((count ?? 0) > 0) return;
  await supabaseAdmin()
    .from("savings_categories")
    .insert(
      DEFAULT_SAVINGS_CATEGORIES.map((name, i) => ({
        user_id: userId,
        name,
        monthly_plan: 0,
        sort_order: i,
      })),
    );
}

/**
 * Cuánto hace falta ahorrar cada mes para llegar a un objetivo en su fecha
 * límite, dado lo ya acumulado. Mismo cálculo que el objetivo de "En conjunto".
 */
function goalMonthlyNeeded(
  targetAmount: number,
  targetDate: string,
  accumulated: number,
  now: Date,
): { monthlyNeeded: number; daysLeft: number } {
  const target = new Date(targetDate);
  const daysLeft = Math.max(0, Math.ceil((target.getTime() - now.getTime()) / 86400000));
  const monthsLeft = Math.max(1, daysLeft / 30);
  const remaining = targetAmount - accumulated;
  const monthlyNeeded = Math.max(0, Math.round(remaining / monthsLeft));
  return { monthlyNeeded, daysLeft };
}

export interface SavingsCategoryView {
  id: string;
  name: string;
  monthlyPlan: number; // importe fijo, o calculado si hay objetivo por plazo
  thisMonth: number; // ahorrado este mes en la categoría
  accumulated: number; // acumulado histórico
  byMonth: Record<string, number>; // "YYYY-MM" -> ahorrado ese mes
  targetAmount: number | null;
  targetDate: string | null;
  daysLeft: number | null;
}

export interface SavingsData {
  thisMonth: number; // total ahorrado este mes
  monthlyPlan: number; // suma de planes mensuales
  yearTotal: number; // acumulado del año en curso
  total: number; // acumulado histórico total
  currentMonth: string; // "YYYY-MM" del mes en curso
  categories: SavingsCategoryView[];
  monthly: { month: string; amount: number }[]; // últimos 12 meses
  months: { value: string; label: string }[]; // selector (12 meses, recientes primero)
}

export async function getSavings(userId: string): Promise<SavingsData> {
  await ensureSavingsCategories(userId);

  const now = new Date();
  const mk = monthKey(now);
  const year = String(now.getFullYear());

  const [{ data: cats }, { data: entriesRaw }] = await Promise.all([
    supabaseAdmin()
      .from("savings_categories")
      .select("*")
      .eq("user_id", userId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabaseAdmin().from("savings_entries").select("*").eq("user_id", userId),
  ]);

  const categories = (cats as SavingsCategory[]) ?? [];
  const entries = (entriesRaw as SavingsEntry[]) ?? [];

  // Claves de los últimos 12 meses (antiguo -> reciente).
  const monthKeys = Array.from({ length: 12 }, (_, i) => {
    const d = subMonths(startOfMonth(now), 11 - i);
    return { key: monthKey(d), date: d };
  });

  const byCat = (id: string) => entries.filter((e) => e.category_id === id);
  const catViews: SavingsCategoryView[] = categories.map((c) => {
    const mine = byCat(c.id);
    const byMonth: Record<string, number> = {};
    for (const { key } of monthKeys) byMonth[key] = sum(mine.filter((e) => e.month === key));
    const accumulated = sum(mine);

    const hasGoal = c.target_amount != null && c.target_date != null && Number(c.target_amount) > 0;
    const goal = hasGoal
      ? goalMonthlyNeeded(Number(c.target_amount), c.target_date as string, accumulated, now)
      : null;

    return {
      id: c.id,
      name: c.name,
      monthlyPlan: goal ? goal.monthlyNeeded : Number(c.monthly_plan),
      thisMonth: sum(mine.filter((e) => e.month === mk)),
      accumulated,
      byMonth,
      targetAmount: hasGoal ? Number(c.target_amount) : null,
      targetDate: hasGoal ? c.target_date : null,
      daysLeft: goal ? goal.daysLeft : null,
    };
  });

  const thisMonth = sum(entries.filter((e) => e.month === mk));
  const yearTotal = sum(entries.filter((e) => e.month.startsWith(year)));
  const total = sum(entries);
  const monthlyPlan = catViews.reduce((a, c) => a + c.monthlyPlan, 0);

  // Serie de los últimos 12 meses (para la gráfica).
  const monthly = monthKeys.map(({ key, date }) => ({
    month: monthShort(date),
    amount: sum(entries.filter((e) => e.month === key)),
  }));

  // Opciones del selector de mes (recientes primero).
  const months = [...monthKeys].reverse().map(({ key, date }) => ({
    value: key,
    label: `${monthShort(date)} ${date.getFullYear()}`,
  }));

  return {
    thisMonth,
    monthlyPlan,
    yearTotal,
    total,
    currentMonth: mk,
    categories: catViews,
    monthly,
    months,
  };
}

/** Total ahorrado en un mes concreto ("YYYY-MM"). */
export async function getMonthSavings(userId: string, mk: string): Promise<number> {
  const { data } = await supabaseAdmin()
    .from("savings_entries")
    .select("amount")
    .eq("user_id", userId)
    .eq("month", mk);
  return sum((data as { amount: number }[]) ?? []);
}

// ---------------------------------------------------------------------------
// Vacaciones
// ---------------------------------------------------------------------------

export interface VacationExpenseView {
  id: string;
  concepto: string | null;
  notas: string | null;
  category: string | null;
  amount: number;
  occurred_at: string;
}
export interface VacationView extends VacationPeriod {
  spent: number;
  pct: number;
  txCount: number;
  expenses: VacationExpenseView[];
  grupo: GrupoConDetalle | null;
}
export interface VacationsData {
  active: VacationView | null;
  closed: VacationView[];
  /** Grupos de "En conjunto" a los que el usuario pertenece, para vincular a un viaje. */
  availableGrupos: { id: string; name: string }[];
}

interface VacTx {
  id: string;
  vacation_id: string;
  type: string;
  amount: number;
  merchant: string | null;
  description: string | null;
  category: string | null;
  occurred_at: string;
}

export async function getVacations(userId: string): Promise<VacationsData> {
  const { data: periods } = await supabaseAdmin()
    .from("vacation_periods")
    .select("*")
    .eq("user_id", userId)
    .order("start_date", { ascending: false });

  const list = (periods as VacationPeriod[]) ?? [];

  const gruposData = await getGrupos(userId);
  const grupoMap = new Map(gruposData.grupos.map((g) => [g.id, g]));
  const availableGrupos = gruposData.grupos.map((g) => ({ id: g.id, name: g.name }));

  if (list.length === 0) return { active: null, closed: [], availableGrupos };

  const { data: tx } = await supabaseAdmin()
    .from("transactions")
    .select("id, vacation_id, type, amount, merchant, description, category, occurred_at")
    .eq("user_id", userId)
    .in(
      "vacation_id",
      list.map((v) => v.id),
    )
    .order("occurred_at", { ascending: false });
  const vtx = (tx as VacTx[]) ?? [];

  const enrich = (v: VacationPeriod): VacationView => {
    const rows = vtx.filter((t) => t.vacation_id === v.id && t.type === "expense");
    const spent = sum(rows);
    const budget = Number(v.budget);
    return {
      ...v,
      spent,
      pct: budget > 0 ? Math.round((spent / budget) * 100) : 0,
      txCount: rows.length,
      expenses: rows.map((r) => ({
        id: r.id,
        concepto: r.merchant,
        notas: r.description,
        category: r.category,
        amount: Number(r.amount),
        occurred_at: r.occurred_at,
      })),
      grupo: v.grupo_id ? grupoMap.get(v.grupo_id) ?? null : null,
    };
  };

  return {
    active: list.filter((v) => v.status === "active").map(enrich)[0] ?? null,
    closed: list.filter((v) => v.status === "closed").map(enrich),
    availableGrupos,
  };
}

// ---------------------------------------------------------------------------
// Notificaciones
// ---------------------------------------------------------------------------

export async function getPendingInvites(userId: string): Promise<GrupoInvite[]> {
  const { data: membresias } = await supabaseAdmin()
    .from("grupo_miembros")
    .select("grupo_id, invited_by, created_at")
    .eq("user_id", userId)
    .eq("status", "pending");

  if (!membresias || membresias.length === 0) return [];

  const grupoIds = membresias.map((m: { grupo_id: string }) => m.grupo_id);
  const inviterIds = Array.from(new Set(membresias.map((m: { invited_by: string }) => m.invited_by)));

  const [{ data: grupos }, { data: inviters }] = await Promise.all([
    supabaseAdmin().from("grupos").select("id, name").in("id", grupoIds),
    supabaseAdmin().schema("next_auth").from("users").select("id, name, email").in("id", inviterIds),
  ]);

  const grupoMap = new Map((grupos ?? []).map((g: { id: string; name: string }) => [g.id, g]));
  const inviterMap = new Map(
    (inviters ?? []).map((u: { id: string; name: string | null; email: string | null }) => [u.id, u]),
  );

  return membresias.map((m: { grupo_id: string; invited_by: string; created_at: string }) => ({
    grupo_id: m.grupo_id,
    grupo_name: grupoMap.get(m.grupo_id)?.name ?? "",
    invited_by_name: inviterMap.get(m.invited_by)?.name ?? null,
    invited_by_email: inviterMap.get(m.invited_by)?.email ?? null,
    created_at: m.created_at,
  }));
}

/** Últimas notificaciones en app (alertas de presupuesto, etc.), más recientes primero. */
export async function getNotifications(userId: string, limit = 20): Promise<AppNotification[]> {
  const { data } = await supabaseAdmin()
    .from("notifications")
    .select("id, type, title, body, data, read, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data as AppNotification[]) ?? [];
}

// ---------------------------------------------------------------------------
// Grupos (gastos compartidos)
// ---------------------------------------------------------------------------

export async function getGrupos(userId: string): Promise<GruposData> {
  const supabase = supabaseAdmin();

  // Todos los grupos_miembros del usuario (accepted y pending recibidos)
  const { data: misMembresias } = await supabase
    .from("grupo_miembros")
    .select("grupo_id, status, invited_by")
    .eq("user_id", userId);

  const membresiasPorGrupo = (misMembresias ?? []) as {
    grupo_id: string;
    status: string;
    invited_by: string;
  }[];

  const gruposAceptadosIds = membresiasPorGrupo
    .filter((m) => m.status === "accepted")
    .map((m) => m.grupo_id);
  const pendingIds = membresiasPorGrupo
    .filter((m) => m.status === "pending")
    .map((m) => m.grupo_id);

  // Invitaciones pendientes
  let pendingInvites: GrupoInvite[] = [];
  if (pendingIds.length > 0) {
    const { data: pendingGrupos } = await supabase
      .from("grupos")
      .select("id, name")
      .in("id", pendingIds);

    const invitedByIds = membresiasPorGrupo
      .filter((m) => m.status === "pending")
      .map((m) => m.invited_by);
    const uniqueInviterIds = Array.from(new Set(invitedByIds));

    const { data: inviters } = await supabase
      .schema("next_auth")
      .from("users")
      .select("id, name, email")
      .in("id", uniqueInviterIds);

    const inviterMap = new Map(
      (inviters ?? []).map((u: { id: string; name: string | null; email: string | null }) => [u.id, u]),
    );

    pendingInvites = membresiasPorGrupo
      .filter((m) => m.status === "pending")
      .map((m) => {
        const grupo = (pendingGrupos ?? []).find((g: { id: string; name: string }) => g.id === m.grupo_id);
        const inviter = inviterMap.get(m.invited_by);
        return {
          grupo_id: m.grupo_id,
          grupo_name: grupo?.name ?? "",
          invited_by_name: inviter?.name ?? null,
          invited_by_email: inviter?.email ?? null,
          created_at: "",
        } as GrupoInvite;
      });
  }

  if (gruposAceptadosIds.length === 0) {
    return { grupos: [], pendingInvites };
  }

  // Datos de los grupos
  const [{ data: gruposRaw }, { data: miembrosRaw }, { data: gastosRaw }, { data: settlementsRaw }, { data: vacationLinksRaw }, { data: aportacionesRaw }] =
    await Promise.all([
      supabase.from("grupos").select("*").in("id", gruposAceptadosIds),
      supabase
        .from("grupo_miembros")
        .select("*")
        .in("grupo_id", gruposAceptadosIds),
      supabase
        .from("grupo_gastos")
        .select("*")
        .in("grupo_id", gruposAceptadosIds)
        .order("occurred_at", { ascending: false }),
      supabase
        .from("grupo_settlements")
        .select("*")
        .in("grupo_id", gruposAceptadosIds),
      supabase
        .from("vacation_periods")
        .select("grupo_id, name")
        .eq("user_id", userId)
        .in("grupo_id", gruposAceptadosIds),
      supabase
        .from("grupo_aportaciones")
        .select("*")
        .in("grupo_id", gruposAceptadosIds)
        .order("occurred_at", { ascending: false }),
    ]);

  // Nombre del viaje vinculado a cada grupo (si lo hay), para mostrar un
  // aviso en "En conjunto" y que no parezca un grupo suelto/duplicado.
  const vacationNameByGrupo = new Map(
    ((vacationLinksRaw ?? []) as { grupo_id: string | null; name: string }[])
      .filter((v): v is { grupo_id: string; name: string } => !!v.grupo_id)
      .map((v) => [v.grupo_id, v.name]),
  );

  const settlements = (settlementsRaw ?? []) as {
    id: string;
    grupo_id: string;
    from_user: string;
    to_user: string;
    amount: number;
    created_at: string;
  }[];

  // Re-fetch partes solo si hay gastos
  const gastos = (gastosRaw ?? []) as {
    id: string;
    grupo_id: string;
    paid_by: string;
    description: string;
    amount: number;
    occurred_at: string;
    created_at: string;
    tipo: GrupoGasto["tipo"];
  }[];

  const aportaciones = (aportacionesRaw ?? []) as {
    id: string;
    grupo_id: string;
    user_id: string;
    description: string | null;
    amount: number;
    occurred_at: string;
    created_at: string;
  }[];

  let partes: {
    id: string;
    gasto_id: string;
    user_id: string;
    amount: number;
    settled: boolean;
    settled_at: string | null;
  }[] = [];

  if (gastos.length > 0) {
    const { data: partesData } = await supabase
      .from("grupo_gasto_partes")
      .select("*")
      .in("gasto_id", gastos.map((g) => g.id));
    partes = (partesData ?? []) as typeof partes;
  }

  // Recopilar todos los user_ids para enriquecer con nombre/email
  const miembros = (miembrosRaw ?? []) as {
    id: string;
    grupo_id: string;
    user_id: string;
    invited_by: string;
    status: string;
    created_at: string;
  }[];

  // Incluye también a los participantes de cada gasto (partes), no solo a los
  // miembros actuales y a quien pagó: alguien puede haber dejado el grupo
  // después de participar en un gasto, y su nombre debe seguir resolviéndose.
  const allUserIds = Array.from(
    new Set([
      ...miembros.map((m) => m.user_id),
      ...gastos.map((g) => g.paid_by),
      ...partes.map((p) => p.user_id),
      ...aportaciones.map((a) => a.user_id),
    ]),
  );

  const { data: usersData } = await supabase
    .schema("next_auth")
    .from("users")
    .select("id, name, email")
    .in("id", allUserIds);

  const userMap = new Map(
    (usersData ?? []).map((u: { id: string; name: string | null; email: string | null }) => [u.id, u]),
  );

  const grupos: GrupoConDetalle[] = (gruposRaw ?? []).map(
    (g: { id: string; name: string; created_by: string; created_at: string; fondo_comun: boolean; fondo_comun_total: number | null }) => {
      const grupoMiembros: GrupoMiembro[] = miembros
        .filter((m) => m.grupo_id === g.id)
        .map((m) => ({
          ...m,
          status: m.status as GrupoMiembro["status"],
          display_name: userMap.get(m.user_id)?.name ?? null,
          email: userMap.get(m.user_id)?.email ?? null,
        }));

      const grupoGastos = gastos
        .filter((gasto) => gasto.grupo_id === g.id)
        .map((gasto) => ({
          ...gasto,
          amount: Number(gasto.amount),
          partes: partes
            .filter((p) => p.gasto_id === gasto.id)
            .map((p) => ({
              ...p,
              amount: Number(p.amount),
              display_name: userMap.get(p.user_id)?.name ?? null,
              email: userMap.get(p.user_id)?.email ?? null,
            })),
          paid_by_name: userMap.get(gasto.paid_by)?.name ?? null,
        }))
        .sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : a.occurred_at > b.occurred_at ? -1 : 0));

      // Balance neto GLOBAL de cada miembro aceptado (no solo frente a mí):
      // lo que le deben en total menos lo que debe en total, sumando todos
      // los gastos del grupo (sin filtrar por contraparte).
      const aceptados = grupoMiembros.filter((m) => m.status === "accepted");
      const gastosSettlements = settlements.filter((s) => s.grupo_id === g.id);
      const rawNets = new Map<string, number>(aceptados.map((m) => [m.user_id, 0]));

      for (const gasto of grupoGastos) {
        for (const parte of gasto.partes) {
          if (parte.settled || parte.user_id === gasto.paid_by) continue;
          rawNets.set(gasto.paid_by, (rawNets.get(gasto.paid_by) ?? 0) + parte.amount);
          rawNets.set(parte.user_id, (rawNets.get(parte.user_id) ?? 0) - parte.amount);
        }
      }
      // Pagos ya registrados para saldar cuentas (ver simplifyDebts más abajo):
      // reducen lo que debe quien pagó y lo que le deben a quien cobró.
      for (const s of gastosSettlements) {
        rawNets.set(s.from_user, (rawNets.get(s.from_user) ?? 0) + s.amount);
        rawNets.set(s.to_user, (rawNets.get(s.to_user) ?? 0) - s.amount);
      }

      // Algoritmo de simplificación de deudas sobre el grupo completo: da el
      // número mínimo de pagos para saldar todas las cuentas (los ciclos de
      // deuda entre 3+ personas se cancelan solos, ver src/lib/debt-simplify.ts).
      const groupTx = simplifyDebts(
        Array.from(rawNets.entries()).map(([uid, net]) => ({ userId: uid, net })),
      );

      // "balances" son las transacciones simplificadas en las que participo,
      // vistas desde mi perspectiva (igual forma que antes: net>0 = me deben).
      const balances: GrupoBalance[] = groupTx
        .filter((tx) => tx.from === userId || tx.to === userId)
        .map((tx) => {
          const otherId = tx.from === userId ? tx.to : tx.from;
          return {
            user_id: otherId,
            display_name: userMap.get(otherId)?.name ?? null,
            email: userMap.get(otherId)?.email ?? null,
            net: tx.from === userId ? -tx.amount : tx.amount,
          };
        });

      const fondoComunGastado = grupoGastos
        .filter((gasto) => gasto.tipo === "bote")
        .reduce((a, gasto) => a + gasto.amount, 0);

      const grupoAportaciones: GrupoAportacion[] = aportaciones
        .filter((a) => a.grupo_id === g.id)
        .map((a) => ({
          ...a,
          amount: Number(a.amount),
          display_name: userMap.get(a.user_id)?.name ?? null,
          email: userMap.get(a.user_id)?.email ?? null,
        }));

      return {
        id: g.id,
        name: g.name,
        created_by: g.created_by,
        fondo_comun: g.fondo_comun,
        fondo_comun_total: g.fondo_comun_total !== null ? Number(g.fondo_comun_total) : null,
        fondoComunGastado,
        members: grupoMiembros,
        gastos: grupoGastos,
        aportaciones: grupoAportaciones,
        balances,
        linkedVacationName: vacationNameByGrupo.get(g.id) ?? null,
      };
    },
  );

  return { grupos, pendingInvites };
}
