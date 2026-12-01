/**
 * Registro de contactos en Supabase (PostgREST), solo en el servidor.
 *
 *  - Se activa con SUPABASE_URL y SUPABASE_SECRET_KEY (o SUPABASE_SERVICE_ROLE_KEY) y solo en modo real:
 *    la demo pública con datos ficticios nunca escribe en la base de datos.
 *  - La clave secreta salta RLS; las tablas tienen RLS activado y sin políticas, así que la clave
 *    pública (anon/publishable) no puede leer ni escribir nada. SQL en docs/supabase.sql.
 *  - "Un contacto por teléfono" lo garantiza la clave primaria de la tabla, no solo el código:
 *    dos instancias de Vercel a la vez no pueden registrar el mismo teléfono dos veces.
 *  - Los errores nunca incluyen la clave ni el cuerpo de la respuesta.
 */
import { z } from "zod";
import type { Contacto, RegistroContactos } from "./contactos";

export class ErrorRegistro extends Error {}

export type ConfigSupabase = { url: string; clave: string };

export function configSupabase(env: Record<string, string | undefined> = process.env): ConfigSupabase | null {
  const url = env.SUPABASE_URL?.trim().replace(/\/$/, "");
  const clave = (env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  if (!url || !clave) return null;
  if (!/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url)) throw new ErrorRegistro("SUPABASE_URL debe ser la URL https del proyecto (sin ruta).");
  return { url, clave };
}

const FilaContacto = z.object({ telefono: z.string(), negocio_id: z.string(), nombre: z.string(), fecha: z.string() });
const FilaTelefono = z.object({ telefono: z.string() });

/** Solo dígitos: es lo único que se interpola en la URL. */
const listaIn = (telefonos: string[]) => {
  if (!telefonos.every((t) => /^\d{1,15}$/.test(t))) throw new ErrorRegistro("Teléfono inválido.");
  return `in.(${telefonos.join(",")})`;
};

export class RegistroSupabase implements RegistroContactos {
  constructor(
    private readonly config: ConfigSupabase,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private async pedir(ruta: string, init: RequestInit = {}): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetcher(`${this.config.url}/rest/v1/${ruta}`, {
        ...init,
        headers: {
          apikey: this.config.clave,
          Authorization: `Bearer ${this.config.clave}`,
          "Content-Type": "application/json",
          ...(init.headers as Record<string, string> | undefined),
        },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new ErrorRegistro("No se pudo conectar con la base de datos.");
    }
    return res;
  }

  private async leer<T>(ruta: string, esquema: z.ZodType<T>): Promise<T[]> {
    const res = await this.pedir(ruta);
    if (!res.ok) throw new ErrorRegistro(`La base de datos respondió ${res.status}.`);
    const filas = z.array(esquema).safeParse(await res.json().catch(() => null));
    if (!filas.success) throw new ErrorRegistro("Respuesta inesperada de la base de datos.");
    return filas.data;
  }

  async contactos(telefonos: string[]): Promise<Contacto[]> {
    if (telefonos.length === 0) return [];
    const filas = await this.leer(`radar_contactos?select=telefono,negocio_id,nombre,fecha&telefono=${listaIn(telefonos)}`, FilaContacto);
    return filas.map((f) => ({ telefono: f.telefono, negocioId: f.negocio_id, nombre: f.nombre, fecha: new Date(f.fecha).toISOString() }));
  }

  async bloqueados(telefonos: string[]): Promise<Set<string>> {
    if (telefonos.length === 0) return new Set();
    const filas = await this.leer(`radar_no_contactar?select=telefono&telefono=${listaIn(telefonos)}`, FilaTelefono);
    return new Set(filas.map((f) => f.telefono));
  }

  async contactosEntre(desde: string, hasta: string): Promise<number> {
    const q = `radar_contactos?select=telefono&fecha=gte.${encodeURIComponent(desde)}&fecha=lt.${encodeURIComponent(hasta)}&limit=1`;
    const res = await this.pedir(q, { headers: { Prefer: "count=exact" } });
    if (!res.ok) throw new ErrorRegistro(`La base de datos respondió ${res.status}.`);
    // Content-Range: "0-0/7" o "*/0"
    const total = Number(res.headers.get("content-range")?.split("/")[1]);
    if (!Number.isInteger(total) || total < 0) throw new ErrorRegistro("Respuesta inesperada de la base de datos.");
    return total;
  }

  async insertarContacto(c: Contacto): Promise<"ok" | "duplicado"> {
    const res = await this.pedir("radar_contactos", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ telefono: c.telefono, negocio_id: c.negocioId, nombre: c.nombre, fecha: c.fecha }),
    });
    if (res.status === 409) return "duplicado"; // clave primaria: ese teléfono ya está
    if (!res.ok) throw new ErrorRegistro(`La base de datos respondió ${res.status}.`);
    return "ok";
  }

  async bloquear(telefono: string, fecha: string): Promise<void> {
    const res = await this.pedir("radar_no_contactar?on_conflict=telefono", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({ telefono, fecha }),
    });
    if (!res.ok) throw new ErrorRegistro(`La base de datos respondió ${res.status}.`);
  }
}
