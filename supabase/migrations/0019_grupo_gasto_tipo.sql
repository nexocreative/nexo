-- Gastos "del bote común": se registran igual pero no generan deuda entre
-- miembros (no se reparten en grupo_gasto_partes), porque ya están cubiertos
-- por un fondo común aportado de antemano.
alter table grupo_gastos
  add column tipo text not null default 'repartido'
  check (tipo in ('repartido', 'bote'));
