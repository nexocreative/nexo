-- =============================================================
-- 0020_recurring_day_31.sql
-- Permite día 1-31 en movimientos fijos (antes 1-28). Un día que no
-- exista en un mes concreto (p.ej. 31 en abril, o 29-31 en febrero)
-- se recorta al último día de ese mes al generar la transacción
-- (ver materializeRecurring en src/lib/data/queries.ts).
-- =============================================================

alter table public.recurring_rules
  drop constraint if exists recurring_rules_day_of_month_check;

alter table public.recurring_rules
  add constraint recurring_rules_day_of_month_check
  check (day_of_month between 1 and 31);
