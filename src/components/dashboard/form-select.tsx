"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const EMPTY = "__empty__";

export interface FormSelectOption {
  value: string;
  label: string;
  className?: string;
}

export function FormSelect({
  value,
  onValueChange,
  options,
  placeholder,
  className,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: FormSelectOption[];
  placeholder?: string;
  className?: string;
}) {
  return (
    <Select
      value={value === "" ? EMPTY : value}
      onValueChange={(v) => onValueChange(v === EMPTY ? "" : v)}
    >
      <SelectTrigger
        className={cn(
          "h-auto w-full rounded-xl border border-border bg-card py-2.5 pl-3 pr-3 text-sm font-normal shadow-none focus:border-primary/50 focus:ring-0",
          className,
        )}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value === "" ? EMPTY : o.value} value={o.value === "" ? EMPTY : o.value} className={o.className}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
