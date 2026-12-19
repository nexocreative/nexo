import { requireUserId, getGrupos } from "@/lib/data/queries";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getFreeAiTrialRemaining } from "@/lib/billing";
import { AddExpense } from "@/components/dashboard/add-expense";

export default async function AnadirPage() {
  const userId = await requireUserId();

  const [{ data }, aiTrial, gruposData] = await Promise.all([
    supabaseAdmin()
      .from("transactions")
      .select("category")
      .eq("user_id", userId)
      .eq("type", "income")
      .not("category", "is", null),
    getFreeAiTrialRemaining(userId),
    getGrupos(userId),
  ]);

  const incomeCategories = Array.from(
    new Set([
      "Salario",
      "Otros",
      ...((data ?? []).map((r) => r.category).filter((c): c is string => !!c)),
    ]),
  );

  const grupos = gruposData.grupos.map((g) => ({
    id: g.id,
    name: g.name,
    memberIds: g.members.filter((m) => m.status === "accepted").map((m) => m.user_id),
  }));

  return (
    <AddExpense
      incomeCategories={incomeCategories}
      aiTrial={aiTrial}
      grupos={grupos}
      currentUserId={userId}
    />
  );
}
