/**
 * Almacén de Radar Pyme.
 *  - Prospectos: caché en memoria. No hace falta persistirlos: los ficticios se reconstruyen desde su id
 *    y los reales desde su id firmado (ver vista.ts → prospectoPorId).
 *  - Contactos y lista de no contactar: en un RegistroContactos. En modo real con SUPABASE_URL y
 *    SUPABASE_SECRET_KEY se guardan en Supabase (sobreviven a reinicios y se comparten entre instancias);
 *    si no, en memoria (modo demo y tests).
 * Las reglas de contacto viven en contactos.ts (decidirContacto).
 */
import { limites } from "./config";
import { decidirContacto, diaUTC, RegistroEnMemoria, telefonoValido, type RegistroContactos, type ResultadoContacto } from "./contactos";
import { placesActivo } from "./fuentes/places";
import { configSupabase, RegistroSupabase } from "./supabase";
import type { Prospecto } from "./tipos";

export type { ResultadoContacto } from "./contactos";

const MAX_PROSPECTOS = 2000;

export type EstadoContacto = { contactadoEl: string | null; bloqueado: boolean };

let supabaseCache: { clave: string; registro: RegistroSupabase } | null = null;

/** Supabase solo en modo real y con sus variables; si no, null (se usa la memoria). */
export function registroSupabaseActivo(): RegistroSupabase | null {
  if (!placesActivo()) return null;
  const config = configSupabase();
  if (!config) return null;
  const clave = `${config.url}|${config.clave}`;
  if (supabaseCache?.clave !== clave) supabaseCache = { clave, registro: new RegistroSupabase(config) };
  return supabaseCache.registro;
}

export class Almacen {
  private prospectos = new Map<string, Prospecto>();
  private porNegocio = new Map<string, string>();
  private readonly memoria = new RegistroEnMemoria();

  /** Sin registro fijo, elige en cada llamada: Supabase si está configurado, si no la memoria. */
  constructor(
    private readonly topeDiario: number = limites.maxContactosPorDia,
    private readonly registroFijo?: RegistroContactos,
  ) {}

  private get registro(): RegistroContactos {
    return this.registroFijo ?? registroSupabaseActivo() ?? this.memoria;
  }

  /**
   * Guarda o actualiza. Un mismo negocio conserva su id (y su enlace de demo).
   * Los negocios reales reciben su id firmado (o un UUID aleatorio); los ficticios del modo demo usan
   * su propio id, así la demo se puede reconstruir aunque el servidor se reinicie.
   */
  guardar(p: Omit<Prospecto, "id">, idFirmado?: string | null): Prospecto {
    const existente = this.porNegocio.get(p.negocio.id);
    const id = existente ?? (p.negocio.fuente === "demo" ? p.negocio.id : (idFirmado ?? crypto.randomUUID()));
    const prospecto: Prospecto = { ...p, id };
    this.prospectos.set(id, prospecto);
    this.porNegocio.set(p.negocio.id, id);
    if (this.prospectos.size > MAX_PROSPECTOS) {
      const masViejo = this.prospectos.keys().next().value as string;
      const viejo = this.prospectos.get(masViejo)!;
      this.prospectos.delete(masViejo);
      this.porNegocio.delete(viejo.negocio.id);
    }
    return prospecto;
  }

  obtener(id: string): Prospecto | undefined {
    return this.prospectos.get(id);
  }

  /** Estado de contacto de varios prospectos con dos consultas, no una por negocio. */
  async estados(ps: Prospecto[]): Promise<Map<string, EstadoContacto>> {
    const telefonos = [...new Set(ps.map((p) => telefonoValido(p.negocio.telefono)).filter((t): t is string => t !== null))];
    const [contactos, bloqueados] = await Promise.all([this.registro.contactos(telefonos), this.registro.bloqueados(telefonos)]);
    const fechaPorTelefono = new Map(contactos.map((c) => [c.telefono, c.fecha]));
    return new Map(
      ps.map((p) => {
        const t = telefonoValido(p.negocio.telefono);
        return [p.id, { contactadoEl: t ? (fechaPorTelefono.get(t) ?? null) : null, bloqueado: t ? bloqueados.has(t) : false }];
      }),
    );
  }

  async contactosDelDia(ahora: Date): Promise<number> {
    const { desde, hasta } = diaUTC(ahora);
    return this.registro.contactosEntre(desde, hasta);
  }

  async registrarContacto(id: string, ahora: Date = new Date()): Promise<ResultadoContacto> {
    const p = this.prospectos.get(id);
    if (!p) return { ok: false, motivo: "no-existe" };
    const telefono = telefonoValido(p.negocio.telefono);
    const registro = this.registro;
    const [bloqueados, contactos, hechosHoy] = telefono
      ? await Promise.all([registro.bloqueados([telefono]), registro.contactos([telefono]), this.contactosDelDia(ahora)])
      : [new Set<string>(), [], 0];
    const decision = decidirContacto({
      telefono,
      bloqueado: telefono !== null && bloqueados.has(telefono),
      yaContactado: contactos.length > 0,
      hechosHoy,
      tope: this.topeDiario,
    });
    if (!decision.ok) return decision;
    const fecha = ahora.toISOString();
    // Si otra instancia lo registró entre la lectura y la escritura, manda el registro.
    const r = await registro.insertarContacto({ telefono: telefono!, negocioId: p.negocio.id, nombre: p.negocio.nombre.slice(0, 200), fecha });
    if (r === "duplicado") return { ok: false, motivo: "ya-contactado" };
    return { ok: true, fecha, restantesHoy: decision.restantesHoy };
  }

  async marcarNoContactar(id: string, ahora: Date = new Date()): Promise<boolean> {
    const p = this.prospectos.get(id);
    const telefono = telefonoValido(p?.negocio.telefono);
    if (!p || !telefono) return false;
    await this.registro.bloquear(telefono, ahora.toISOString());
    return true;
  }

  /** Vacía la caché y el registro en memoria. Nunca borra nada de Supabase. */
  reiniciar() {
    this.prospectos.clear();
    this.porNegocio.clear();
    this.memoria.vaciar();
  }
}

// Una sola instancia por proceso (sobrevive a la recarga en caliente de Next en desarrollo).
const g = globalThis as unknown as { __radarAlmacen?: Almacen };
export const almacen: Almacen = (g.__radarAlmacen ??= new Almacen());
