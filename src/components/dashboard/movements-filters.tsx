"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCategories } from "@/components/dashboard/categories-provider";
import { cn } from "@/lib/utils";

const ALL_CATEGORIES = "__all__";

export function MovementsFilters({
  monthOptions,
}: {
  monthOptions: { value: string; label: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const categories = useCategories();

  const type = params.get("type") ?? "all";
  const category = params.get("category") ?? "";
  const month = params.get("month") ?? monthOptions[0]?.value;

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params.toString());
    if (value === null || value === "") next.delete(key);
    else next.set(key, value);
    router.push(`${pathname}?${next.toString()}`);
  }

  const types = [
    { key: "all", label: "Todos" },
    { key: "expense", label: "Gastos" },
    { key: "income", label: "Ingresos" },
  ];

  return (
    <div className="flex flex-col flex-wrap gap-3 sm:flex-row sm:items-center">
      <div className="flex self-start rounded-full bg-muted p-1 sm:self-auto">
        {types.map((t) => (
          <button
            key={t.key}
            onClick={() => setParam("type", t.key === "all" ? null : t.key)}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm font-semibold transition-colors",
              type === t.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex gap-2 sm:ml-auto">
        <Select
          value={category || ALL_CATEGORIES}
          onValueChange={(v) => setParam("category", v === ALL_CATEGORIES ? null : v)}
        >
          <SelectTrigger
            className={cn(
              "h-auto min-w-0 flex-1 gap-2 rounded-full border py-2 pl-4 pr-3 text-sm font-semibold shadow-none focus:ring-0 sm:w-auto sm:flex-none",
              category
                ? "border-primary/40 bg-accent text-accent-foreground"
                : "border-border bg-card text-foreground",
            )}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_CATEGORIES}>Todas las categorías</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c.key} value={c.key}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={month} onValueChange={(v) => setParam("month", v)}>
          <SelectTrigger className="h-auto min-w-0 flex-1 gap-2 rounded-full border border-border bg-card py-2 pl-4 pr-3 text-sm font-semibold text-foreground shadow-none focus:ring-0 sm:w-auto sm:flex-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {monthOptions.map((m) => (
              <SelectItem key={m.value} value={m.value}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
