-- Radar Pyme · tablas de contactos y lista de no contactar.
-- Pégalo en Supabase → SQL Editor → New query → Run. Se puede ejecutar más de una vez.
--
-- Seguridad:
--  - RLS activado y SIN políticas: la clave pública (anon / publishable) no puede leer ni escribir nada.
--  - Solo el servidor de Radar Pyme escribe, con la clave secreta (SUPABASE_SECRET_KEY), que salta RLS.
--  - "Un contacto por teléfono" lo garantiza la clave primaria, también con varias instancias a la vez.

create table if not exists public.radar_contactos (
  telefono   text primary key check (telefono ~ '^[0-9]{8,15}$'),
  negocio_id text not null check (char_length(negocio_id) <= 300),
  nombre     text not null check (char_length(nombre) <= 200),
  fecha      timestamptz not null default now()
);
create index if not exists radar_contactos_fecha on public.radar_contactos (fecha);

create table if not exists public.radar_no_contactar (
  telefono text primary key check (telefono ~ '^[0-9]{8,15}$'),
  fecha    timestamptz not null default now()
);

alter table public.radar_contactos enable row level security;
alter table public.radar_no_contactar enable row level security;
revoke all on public.radar_contactos, public.radar_no_contactar from anon, authenticated;
-- Los proyectos nuevos de Supabase no dan permisos automáticos al rol del servidor: sin esto, 403.
grant usage on schema public to service_role;
grant select, insert on public.radar_contactos, public.radar_no_contactar to service_role;
