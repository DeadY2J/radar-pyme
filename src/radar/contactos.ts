/**
 * Reglas de contacto (la garantía de "nunca envíos masivos"), puras y testeables:
 *  - un teléfono se contacta una sola vez (cadenas con varias fichas cuentan como un contacto);
 *  - hay un tope diario de contactos (config.limites.maxContactosPorDia), por día UTC;
 *  - quien pide no recibir más mensajes entra en la lista de "no contactar" por teléfono.
 *
 * El registro (dónde se guardan los contactos y las bajas) es intercambiable:
 * en memoria para el modo demo y los tests, Supabase en producción (ver supabase.ts).
 */

export type MotivoRechazo = "no-existe" | "sin-telefono" | "ya-contactado" | "no-contactar" | "tope-diario";

export type ResultadoContacto =
  | { ok: true; fecha: string; restantesHoy: number }
  | { ok: false; motivo: MotivoRechazo };

export type Contacto = { telefono: string; negocioId: string; nombre: string; fecha: string };

/** Dónde viven los contactos y la lista de no contactar. Teléfonos siempre como dígitos. */
export interface RegistroContactos {
  /** Contactos ya hechos a alguno de estos teléfonos. */
  contactos(telefonos: string[]): Promise<Contacto[]>;
  /** Cuáles de estos teléfonos están en la lista de no contactar. */
  bloqueados(telefonos: string[]): Promise<Set<string>>;
  /** Contactos registrados en [desde, hasta). */
  contactosEntre(desde: string, hasta: string): Promise<number>;
  /** Guarda el contacto; "duplicado" si ese teléfono ya estaba (lo garantiza el propio registro). */
  insertarContacto(c: Contacto): Promise<"ok" | "duplicado">;
  bloquear(telefono: string, fecha: string): Promise<void>;
}

export const MIN_DIGITOS = 8;

export const digitos = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "");

export const telefonoValido = (t: string | null | undefined) => {
  const d = digitos(t);
  return d.length >= MIN_DIGITOS && d.length <= 15 ? d : null;
};

/** Inicio y fin (exclusivo) del día UTC de `ahora`, en ISO. */
export function diaUTC(ahora: Date): { desde: string; hasta: string } {
  const desde = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate()));
  const hasta = new Date(desde.getTime() + 86_400_000);
  return { desde: desde.toISOString(), hasta: hasta.toISOString() };
}

/** Decide si se puede registrar un contacto. El orden de las comprobaciones importa. */
export function decidirContacto(e: {
  telefono: string | null;
  bloqueado: boolean;
  yaContactado: boolean;
  hechosHoy: number;
  tope: number;
}): { ok: true; restantesHoy: number } | { ok: false; motivo: MotivoRechazo } {
  if (!e.telefono) return { ok: false, motivo: "sin-telefono" };
  if (e.bloqueado) return { ok: false, motivo: "no-contactar" };
  if (e.yaContactado) return { ok: false, motivo: "ya-contactado" };
  if (e.hechosHoy >= e.tope) return { ok: false, motivo: "tope-diario" };
  return { ok: true, restantesHoy: e.tope - e.hechosHoy - 1 };
}

/** Registro en memoria: modo demo y tests. Se pierde al reiniciar el servidor. */
export class RegistroEnMemoria implements RegistroContactos {
  private porTelefono = new Map<string, Contacto>();
  private noContactar = new Map<string, string>();

  async contactos(telefonos: string[]) {
    return telefonos.flatMap((t) => this.porTelefono.get(t) ?? []);
  }
  async bloqueados(telefonos: string[]) {
    return new Set(telefonos.filter((t) => this.noContactar.has(t)));
  }
  async contactosEntre(desde: string, hasta: string) {
    let n = 0;
    for (const c of this.porTelefono.values()) if (c.fecha >= desde && c.fecha < hasta) n++;
    return n;
  }
  async insertarContacto(c: Contacto) {
    if (this.porTelefono.has(c.telefono)) return "duplicado" as const;
    this.porTelefono.set(c.telefono, c);
    return "ok" as const;
  }
  async bloquear(telefono: string, fecha: string) {
    if (!this.noContactar.has(telefono)) this.noContactar.set(telefono, fecha);
  }
  vaciar() {
    this.porTelefono.clear();
    this.noContactar.clear();
  }
}
