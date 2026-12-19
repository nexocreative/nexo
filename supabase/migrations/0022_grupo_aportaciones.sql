-- Aportaciones de dinero al fondo común de un grupo: hasta ahora solo se
-- registraban gastos (dinero que sale), así que no había forma de ver
-- ingresos ni un histórico mensual real del fondo. Esta tabla guarda cada
-- aportación (quién, cuánto, cuándo) para poder calcular el saldo actual del
-- fondo y una gráfica de ingresos/gastos/ahorro en "En conjunto".
create table grupo_aportaciones (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid references grupos(id) on delete cascade not null,
  user_id uuid references next_auth.users(id) not null,
  description text,
  amount numeric not null check (amount > 0),
  occurred_at date not null default current_date,
  created_at timestamptz default now()
);

alter table grupo_aportaciones enable row level security;

-- Visible para miembros aceptados del grupo
create policy "grupo_aportaciones_select" on grupo_aportaciones
  for select using (
    grupo_id in (
      select grupo_id from grupo_miembros
      where user_id = next_auth.uid() and status = 'accepted'
    )
  );

-- Solo se puede registrar una aportación propia, siendo miembro aceptado
create policy "grupo_aportaciones_insert" on grupo_aportaciones
  for insert with check (
    user_id = next_auth.uid()
    and grupo_id in (
      select grupo_id from grupo_miembros
      where user_id = next_auth.uid() and status = 'accepted'
    )
  );

-- Solo quien la registró puede borrarla
create policy "grupo_aportaciones_delete" on grupo_aportaciones
  for delete using (user_id = next_auth.uid());
