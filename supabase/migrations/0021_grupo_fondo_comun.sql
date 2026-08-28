-- =============================================================
-- 0021_grupo_fondo_comun.sql
-- Permite marcar un grupo como "fondo común": los gastos que se
-- añaden en él vienen premarcados como "del bote" (no se reparten),
-- y opcionalmente se guarda el importe total del fondo para poder
-- mostrar qué porcentaje se ha gastado ya.
-- =============================================================

alter table public.grupos
  add column if not exists fondo_comun boolean not null default false,
  add column if not exists fondo_comun_total numeric(12,2);
