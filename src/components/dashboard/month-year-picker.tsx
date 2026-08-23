"use client";

import * as React from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const MONTHS_SHORT = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

interface MonthYearPickerProps {
  value: string;
  onValueChange: (value: string) => void;
  /** Meses seleccionables (define el rango de años navegable). */
  options: { value: string; label: string }[];
  className?: string;
  /** "inline" dibuja la grilla directamente, sin popover (para usar dentro de otro modal/hoja). */
  variant?: "popover" | "inline";
}

function useMonthYearState(value: string, options: MonthYearPickerProps["options"], open: boolean) {
  const allowed = React.useMemo(() => new Set(options.map((o) => o.value)), [options]);
  const years = React.useMemo(() => options.map((o) => Number(o.value.slice(0, 4))), [options]);
  const minYear = years.length ? Math.min(...years) : new Date().getFullYear();
  const maxYear = years.length ? Math.max(...years) : new Date().getFullYear();

  const selectedYear = Number(value.slice(0, 4)) || maxYear;
  const [viewYear, setViewYear] = React.useState(selectedYear);

  React.useEffect(() => {
    if (open) setViewYear(selectedYear);
  }, [open, selectedYear]);

  return { allowed, minYear, maxYear, viewYear, setViewYear };
}

function MonthGrid({
  value,
  onPick,
  allowed,
  minYear,
  maxYear,
  viewYear,
  setViewYear,
}: {
  value: string;
  onPick: (monthIndex: number) => void;
  allowed: Set<string>;
  minYear: number;
  maxYear: number;
  viewYear: number;
  setViewYear: React.Dispatch<React.SetStateAction<number>>;
}) {
  return (
    <>
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setViewYear((y) => y - 1)}
          disabled={viewYear <= minYear}
          aria-label="Año anterior"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-30"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-sm font-bold text-foreground">{viewYear}</span>
        <button
          type="button"
          onClick={() => setViewYear((y) => y + 1)}
          disabled={viewYear >= maxYear}
          aria-label="Año siguiente"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-30"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {MONTHS_SHORT.map((label, i) => {
          const key = `${viewYear}-${String(i + 1).padStart(2, "0")}`;
          const isAllowed = allowed.has(key);
          const isSelected = key === value;
          return (
            <button
              key={label}
              type="button"
              disabled={!isAllowed}
              onClick={() => onPick(i)}
              className={cn(
                "rounded-lg py-2 text-sm font-semibold transition-colors",
                isSelected
                  ? "bg-primary text-primary-foreground"
                  : isAllowed
                    ? "text-foreground hover:bg-muted"
                    : "cursor-not-allowed text-muted-foreground/30",
              )}
            >
              {label}
            </button>
          );
        })}
      </div>
    </>
  );
}

export function MonthYearPicker({ value, onValueChange, options, className, variant = "popover" }: MonthYearPickerProps) {
  const [open, setOpen] = React.useState(false);
  const { allowed, minYear, maxYear, viewYear, setViewYear } = useMonthYearState(value, options, open || variant === "inline");

  const selectedMonthIndex = Number(value.slice(5, 7)) - 1;
  const selectedYear = Number(value.slice(0, 4));
  const selectedLabel = `${MONTHS_SHORT[selectedMonthIndex] ?? value} ${selectedYear}`;

  function pick(monthIndex: number) {
    const key = `${viewYear}-${String(monthIndex + 1).padStart(2, "0")}`;
    if (!allowed.has(key)) return;
    onValueChange(key);
    setOpen(false);
  }

  if (variant === "inline") {
    return (
      <div className={cn("rounded-xl border border-border bg-card p-3", className)}>
        <MonthGrid
          value={value}
          onPick={pick}
          allowed={allowed}
          minYear={minYear}
          maxYear={maxYear}
          viewYear={viewYear}
          setViewYear={setViewYear}
        />
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex h-auto items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground transition-colors",
            className,
          )}
        >
          {selectedLabel}
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3" align="end" side="bottom" collisionPadding={12}>
        <MonthGrid
          value={value}
          onPick={pick}
          allowed={allowed}
          minYear={minYear}
          maxYear={maxYear}
          viewYear={viewYear}
          setViewYear={setViewYear}
        />
      </PopoverContent>
    </Popover>
  );
}
