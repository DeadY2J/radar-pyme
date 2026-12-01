# Estado · Radar Pyme

Revisión del 27/11/2026.

## Contactos y bajas en Supabase (1/12/2026)
- En modo real (con `GOOGLE_PLACES_API_KEY`) y con `SUPABASE_URL` + `SUPABASE_SECRET_KEY`, los contactos hechos y la lista
  de no contactar se guardan en Supabase: sobreviven a reinicios y se comparten entre instancias de Vercel, así que el
  tope diario y las bajas ya son fiables. Sin esas variables (modo demo, tests) todo sigue en memoria.
- Reglas en `src/radar/contactos.ts` (`decidirContacto`, puro), registro en Supabase en `src/radar/supabase.ts`,
  tablas y RLS en `docs/supabase.sql`. Un contacto por teléfono lo garantiza la clave primaria.
- Si Supabase no responde, «Marcar como enviado» devuelve un error y no registra nada.
- Comprobado: typecheck, 84 tests, build y, en producción (1/12/2026), contra el Supabase real: la búsqueda lee las
  tablas y un contacto de prueba queda guardado en `radar_contactos` y sigue marcado tras recargar.
- Los proyectos nuevos de Supabase no dan permisos a `service_role` sobre tablas nuevas: sin los `grant` de
  `docs/supabase.sql` la API devuelve 403.

## Test de humo (28/11/2026, PR de prioridad 4)
- `npm run test:humo` (Playwright): compila, arranca en modo demo y comprueba búsqueda, puntos del radar, ficha, demo por
  negocio y modo presentación, sin errores de consola. 3 tests en verde. No va en la CI (necesita navegador instalado):
  en local, `npx playwright install chromium` la primera vez.

## Modo presentación (28/11/2026, PR de prioridad 2)
- Botón **Modo presentación** (solo en modo demo): reproduce el guion de 60 s de `PROSPECCION.md` con la búsqueda
  precargada (fisioterapia en Buenos Aires), subtítulos con la voz en off, resaltado de cada paso, la demo del negocio en
  un marco, el «Marcar como enviado» y la descarga de los datos del presupuesto. **Reiniciar** lo repite desde cero.
- `POST /api/demo/reiniciar` vacía el almacén para repetir el guion; fuera del modo demo responde 404.
- La demo por negocio (`/demo/…`) admite marcos solo del propio origen (`frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`);
  el resto de páginas sigue con `'none'`/`DENY`.
- Comprobado: typecheck, 65 tests, build; recorrido completo con Playwright sin errores y axe sin incidencias.

## Rediseño visual (28/11/2026, PR de prioridad 1)
- Portada nueva con identidad propia: un sonar barre el plano ilustrativo del barrio y cada negocio aparece como un
  punto cuando el haz pasa por encima; su color y tamaño indican la oportunidad (ámbar = alta). Fondo de noche con ámbar.
- Tipografías locales (OFL): Oxanium para cifras y títulos, Instrument Sans para el texto. Sin servicios externos.
- Los puntos son botones con nombre y puntuación para lector de pantalla; foco visible en ámbar; con
  `prefers-reduced-motion` el haz queda quieto y los puntos aparecen sin animación.
- El plano es solo presentación (`src/app/plano.ts`, con test): coloca cada negocio en su barrio, no en su dirección exacta.
- Comprobado: typecheck, 58 tests, build, axe sin incidencias tras una búsqueda y sin desbordamiento a 375 px.
- La demo por negocio (`/demo/[id]`) mantiene su diseño: es la página del cliente, no la herramienta.

## Revisión del 28/11/2026 (auditoría fase 4)
- CSP completa con nonce por petición (`src/proxy.ts`), verificada en navegador sin errores.
- Typecheck, 56 tests, build y `npm audit` (0 vulnerabilidades) en verde; axe sin incidencias en la vista inicial; sin desbordamiento a 375 px.
- Pendiente con cuentas reales (no se da por bueno): Google Places con `GOOGLE_PLACES_API_KEY` y `RADAR_TOKEN` reales (Jorge aún no tiene la clave), y persistir la lista de no contactar (Supabase).
- Detalle en `AUDITORIA.md`. No desplegado.

## Hecho
- Prospección en modo demo sin clave de Google: busca negocios ficticios por sector y ciudad, puntúa su presencia digital
  (sin inventar datos), genera una demo personalizada por negocio y un mensaje de WhatsApp uno a uno para enviar a mano.
- Reglas de contacto: una vez por negocio, tope diario y lista de no contactar.
- Salida tipada `EntradaPresupuesto` para el presupuesto en PDF (fase 5).
- Fuente real con Google Places API (New), probada solo con respuestas simuladas.
- Comprobado hoy: 53 tests, typecheck, build y `npm audit` (0 vulnerabilidades) en local; CI en verde en `main`.
  Sin voseo ni modismos en los textos de la app. `AUDITORIA.md` al día: sin críticos ni altos abiertos.
- En esta revisión no hizo falta corregir nada.

## Pendiente
- Probar una búsqueda real con `GOOGLE_PLACES_API_KEY` y definir `RADAR_TOKEN` (el modo real queda cerrado sin él).
- Generador del presupuesto en PDF que consuma `EntradaPresupuesto`.
- Límite de peticiones compartido antes de producción (ver AUDITORIA.md). No desplegado.

## Cómo probarlo
```bash
npm ci
npm run dev        # http://localhost:3000, modo demo sin claves
npm test && npm run typecheck && npm run build
npm run test:humo  # test de humo con Playwright
```
