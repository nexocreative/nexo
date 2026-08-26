"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Filter } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { FormSelect } from "@/components/dashboard/form-select";
import { MonthYearPicker } from "@/components/dashboard/month-year-picker";
import { useCategories } from "@/components/dashboard/categories-provider";
import { useMovementsPending } from "@/components/dashboard/movements-pending-context";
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
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const { startTransition } = useMovementsPending();

  const type = params.get("type") ?? "all";
  const category = params.get("category") ?? "";
  const month = params.get("month") ?? monthOptions[0]?.value;

  // Selección en curso dentro del sheet de filtros (móvil): no se aplica
  // hasta pulsar "Aplicar filtros", para no navegar en cada cambio.
  const [draftCategory, setDraftCategory] = React.useState(category);
  const [draftMonth, setDraftMonth] = React.useState(month);

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params.toString());
    if (value === null || value === "") next.delete(key);
    else next.set(key, value);
    startTransition(() => {
      router.push(`${pathname}?${next.toString()}`, { scroll: false });
    });
  }

  function openFilters() {
    setDraftCategory(category);
    setDraftMonth(month);
    setFiltersOpen(true);
  }

  function applyFilters() {
    const next = new URLSearchParams(params.toString());
    if (draftCategory) next.set("category", draftCategory);
    else next.delete("category");
    if (draftMonth) next.set("month", draftMonth);
    else next.delete("month");
    startTransition(() => {
      router.push(`${pathname}?${next.toString()}`, { scroll: false });
    });
    setFiltersOpen(false);
  }

  function clearFilters() {
    setDraftCategory("");
    setDraftMonth(monthOptions[0]?.value ?? "");
    const next = new URLSearchParams(params.toString());
    next.delete("category");
    next.delete("month");
    startTransition(() => {
      router.push(`${pathname}?${next.toString()}`, { scroll: false });
    });
    setFiltersOpen(false);
  }

  const types = [
    { key: "all", label: "Todos" },
    { key: "expense", label: "Gastos" },
    { key: "income", label: "Ingresos" },
  ];

  const categoryOptions = categories.map((c) => ({ value: c.key, label: c.label }));

  return (
    <div className="flex flex-col flex-wrap gap-3 sm:flex-row sm:items-center">
      <div className="flex items-center justify-between gap-2 sm:justify-start">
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

        <div className="flex items-center">
          <button
            onClick={openFilters}
            aria-label="Filtros"
            className={cn(
              "relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors sm:hidden",
              category ? "border-primary/40 bg-accent text-accent-foreground" : "border-border bg-card text-foreground",
            )}
          >
            <Filter className="h-4 w-4" />
            {category && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />}
          </button>
        </div>
      </div>

      <div className="hidden gap-2 sm:flex sm:ml-auto">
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

        <MonthYearPicker
          value={month ?? ""}
          onValueChange={(v) => setParam("month", v)}
          options={monthOptions}
          className="min-w-0 flex-1 py-2 sm:w-auto sm:flex-none"
        />
      </div>

      <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
        <SheetContent side="bottom" className="rounded-t-3xl sm:hidden">
          <SheetTitle>Filtros</SheetTitle>
          <SheetDescription className="sr-only">Filtra los movimientos por categoría y mes</SheetDescription>
          <div className="mt-2 space-y-4">
            <div>
              <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Categoría</label>
              <div className="mt-1.5">
                <FormSelect
                  value={draftCategory}
                  onValueChange={(v) => setDraftCategory(v || "")}
                  options={[{ value: "", label: "Todas las categorías" }, ...categoryOptions]}
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Mes</label>
              <div className="mt-1.5">
                <MonthYearPicker
                  variant="inline"
                  value={draftMonth ?? ""}
                  onValueChange={(v) => setDraftMonth(v)}
                  options={monthOptions}
                />
              </div>
            </div>
          </div>

          <div className="mt-6 flex gap-3">
            <button
              onClick={clearFilters}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-border/60 bg-card px-4 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-muted/40"
            >
              Borrar filtros
            </button>
            <button
              onClick={applyFilters}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/20 transition-transform hover:-translate-y-0.5"
            >
              Aplicar filtros
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
