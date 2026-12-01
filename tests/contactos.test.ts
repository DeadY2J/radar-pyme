import { afterEach, describe, expect, it } from "vitest";
import { Almacen, registroSupabaseActivo } from "@/radar/almacen";
import { ciudades, sectores } from "@/radar/config";
import { decidirContacto, diaUTC, RegistroEnMemoria, telefonoValido } from "@/radar/contactos";
import { negociosDemo } from "@/radar/fuentes/demo";
import { puntuar } from "@/radar/puntuacion";
import { configSupabase, ErrorRegistro, RegistroSupabase } from "@/radar/supabase";

const fisio = sectores.find((s) => s.id === "fisioterapia")!;
const ba = ciudades.find((c) => c.id === "buenos-aires")!;
const ahora = new Date("2026-12-01T22:00:00Z");
const CLAVE = "sb_secret_clave-de-prueba-que-no-debe-salir";

/** Imitación mínima de PostgREST con las dos tablas y la clave primaria por teléfono. */
function supabaseFalso() {
  const contactos = new Map<string, Record<string, string>>();
  const bajas = new Map<string, Record<string, string>>();
  const peticiones: { url: URL; init: RequestInit }[] = [];
  let caido = false;
  const fetcher = (async (entrada: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(entrada));
    peticiones.push({ url, init });
    if (caido) throw new Error("ECONNREFUSED");
    const cabeceras = init.headers as Record<string, string>;
    if (cabeceras.apikey !== CLAVE) return new Response("{}", { status: 401 });
    const tabla = url.pathname.split("/").pop()!;
    const filas = tabla === "radar_contactos" ? contactos : bajas;
    if (init.method === "POST") {
      const fila = JSON.parse(String(init.body));
      if (filas.has(fila.telefono)) {
        return cabeceras.Prefer?.includes("ignore-duplicates") ? new Response(null, { status: 201 }) : new Response('{"code":"23505"}', { status: 409 });
      }
      filas.set(fila.telefono, fila);
      return new Response(null, { status: 201 });
    }
    const filtroIn = url.searchParams.get("telefono")?.match(/^in\.\((.*)\)$/)?.[1].split(",");
    const desde = url.searchParams.getAll("fecha").find((f) => f.startsWith("gte."))?.slice(4);
    const hasta = url.searchParams.getAll("fecha").find((f) => f.startsWith("lt."))?.slice(3);
    const lista = [...filas.values()].filter(
      (f) => (!filtroIn || filtroIn.includes(f.telefono)) && (!desde || f.fecha >= desde) && (!hasta || f.fecha < hasta),
    );
    if (cabeceras.Prefer === "count=exact") return new Response("[]", { status: 200, headers: { "content-range": `*/${lista.length}` } });
    return Response.json(lista);
  }) as typeof fetch;
  return { fetcher, contactos, bajas, peticiones, caer: () => (caido = true) };
}

const guardarEn = (almacen: Almacen, telefono: string | null, id: string) => {
  const base = negociosDemo(fisio, ba)[0];
  const negocio = { ...base, id, fuente: "google" as const, telefono };
  return almacen.guardar({ negocio, puntuacion: puntuar(negocio) }, `g-${id}`);
};

describe("reglas de contacto (motor puro)", () => {
  const base = { telefono: "541155550001", bloqueado: false, yaContactado: false, hechosHoy: 0, tope: 2 };

  it("decide en orden: sin teléfono, bloqueado, ya contactado, tope", () => {
    expect(decidirContacto({ ...base, telefono: null, bloqueado: true })).toEqual({ ok: false, motivo: "sin-telefono" });
    expect(decidirContacto({ ...base, bloqueado: true, yaContactado: true })).toEqual({ ok: false, motivo: "no-contactar" });
    expect(decidirContacto({ ...base, yaContactado: true, hechosHoy: 9 })).toEqual({ ok: false, motivo: "ya-contactado" });
    expect(decidirContacto({ ...base, hechosHoy: 2 })).toEqual({ ok: false, motivo: "tope-diario" });
    expect(decidirContacto({ ...base, hechosHoy: 1 })).toEqual({ ok: true, restantesHoy: 0 });
  });

  it("normaliza teléfonos y rechaza los imposibles", () => {
    expect(telefonoValido("+54 9 11 5555-0001")).toBe("5491155550001");
    expect(telefonoValido("1234")).toBeNull();
    expect(telefonoValido("1".repeat(16))).toBeNull();
    expect(telefonoValido(null)).toBeNull();
  });

  it("el día es el día UTC", () => {
    expect(diaUTC(ahora)).toEqual({ desde: "2026-12-01T00:00:00.000Z", hasta: "2026-12-02T00:00:00.000Z" });
  });
});

describe("contactos persistidos en Supabase", () => {
  it("sobreviven a un reinicio y se comparten entre instancias", async () => {
    const db = supabaseFalso();
    const registro = () => new RegistroSupabase({ url: "https://abc.supabase.co", clave: CLAVE }, db.fetcher);
    const a = new Almacen(15, registro());
    const p = guardarEn(a, "+54 9 11 5555 0001", "1");
    const q = guardarEn(a, "+54 9 11 5555 0002", "2");
    expect(await a.registrarContacto(p.id, ahora)).toMatchObject({ ok: true, restantesHoy: 14 });
    expect(await a.marcarNoContactar(q.id, ahora)).toBe(true);

    // Otra instancia (o el mismo servidor tras reiniciar): misma base de datos, memoria vacía.
    const b = new Almacen(15, registro());
    const p2 = guardarEn(b, "+54 9 11 5555 0001", "1");
    const q2 = guardarEn(b, "+54 9 11 5555 0002", "2");
    expect(await b.contactosDelDia(ahora)).toBe(1);
    expect(await b.registrarContacto(p2.id, ahora)).toEqual({ ok: false, motivo: "ya-contactado" });
    expect(await b.registrarContacto(q2.id, ahora)).toEqual({ ok: false, motivo: "no-contactar" });
    const estados = await b.estados([p2, q2]);
    expect(estados.get(p2.id)).toEqual({ contactadoEl: ahora.toISOString(), bloqueado: false });
    expect(estados.get(q2.id)).toEqual({ contactadoEl: null, bloqueado: true });
    // Marcar dos veces la baja no falla.
    expect(await b.marcarNoContactar(q2.id, ahora)).toBe(true);
    expect(db.bajas.size).toBe(1);
  });

  it("el tope diario cuenta los contactos de todas las instancias", async () => {
    const db = supabaseFalso();
    const reg = new RegistroSupabase({ url: "https://abc.supabase.co", clave: CLAVE }, db.fetcher);
    const a = new Almacen(2, reg);
    const b = new Almacen(2, reg);
    expect((await a.registrarContacto(guardarEn(a, "+51 1 555 0001", "1").id, ahora)).ok).toBe(true);
    expect((await b.registrarContacto(guardarEn(b, "+51 1 555 0002", "2").id, ahora)).ok).toBe(true);
    expect(await a.registrarContacto(guardarEn(a, "+51 1 555 0003", "3").id, ahora)).toEqual({ ok: false, motivo: "tope-diario" });
    expect((await a.registrarContacto(guardarEn(a, "+51 1 555 0003", "3").id, new Date("2026-12-02T09:00:00Z"))).ok).toBe(true);
  });

  it("si otra instancia gana la carrera, la clave primaria lo frena (ya contactado)", async () => {
    const db = supabaseFalso();
    const reg = new RegistroSupabase({ url: "https://abc.supabase.co", clave: CLAVE }, db.fetcher);
    db.contactos.set("51155550001", { telefono: "51155550001", negocio_id: "x", nombre: "x", fecha: ahora.toISOString() });
    expect(await reg.insertarContacto({ telefono: "51155550001", negocioId: "y", nombre: "y", fecha: ahora.toISOString() })).toBe("duplicado");
  });

  it("solo manda dígitos en la URL y la clave solo en cabeceras", async () => {
    const db = supabaseFalso();
    const reg = new RegistroSupabase({ url: "https://abc.supabase.co", clave: CLAVE }, db.fetcher);
    await reg.contactos(["5491155550001", "5491155550002"]);
    const { url, init } = db.peticiones[0];
    expect(url.searchParams.get("telefono")).toBe("in.(5491155550001,5491155550002)");
    expect(url.toString()).not.toContain(CLAVE);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${CLAVE}`);
    await expect(reg.contactos(["1),telefono.neq.(0"])).rejects.toThrow(ErrorRegistro);
  });

  it("los errores no filtran la clave y no dan nada por enviado", async () => {
    const db = supabaseFalso();
    const malo = new RegistroSupabase({ url: "https://abc.supabase.co", clave: "otra-clave" }, db.fetcher);
    const a = new Almacen(15, malo);
    const p = guardarEn(a, "+54 9 11 5555 0001", "1");
    const e = await a.registrarContacto(p.id, ahora).catch((x: Error) => x);
    expect(e).toBeInstanceOf(ErrorRegistro);
    expect((e as Error).message).not.toContain("otra-clave");
    db.caer();
    await expect(new Almacen(15, new RegistroSupabase({ url: "https://abc.supabase.co", clave: CLAVE }, db.fetcher)).contactosDelDia(ahora)).rejects.toThrow(
      "No se pudo conectar con la base de datos.",
    );
    expect(db.contactos.size).toBe(0);
  });
});

describe("cuándo se usa Supabase", () => {
  const entorno = { ...process.env };
  afterEach(() => { process.env = { ...entorno }; });

  it("lee la configuración y rechaza URLs que no son https", () => {
    expect(configSupabase({})).toBeNull();
    expect(configSupabase({ SUPABASE_URL: "https://abc.supabase.co/", SUPABASE_SECRET_KEY: " k " })).toEqual({ url: "https://abc.supabase.co", clave: "k" });
    expect(configSupabase({ SUPABASE_URL: "https://abc.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" })?.clave).toBe("k");
    expect(() => configSupabase({ SUPABASE_URL: "http://abc.supabase.co", SUPABASE_SECRET_KEY: "k" })).toThrow(ErrorRegistro);
  });

  it("solo en modo real: la demo pública nunca escribe en la base de datos", () => {
    process.env.SUPABASE_URL = "https://abc.supabase.co";
    process.env.SUPABASE_SECRET_KEY = "k";
    delete process.env.GOOGLE_PLACES_API_KEY;
    expect(registroSupabaseActivo()).toBeNull();
    process.env.GOOGLE_PLACES_API_KEY = "clave";
    expect(registroSupabaseActivo()).toBeInstanceOf(RegistroSupabase);
    delete process.env.SUPABASE_SECRET_KEY;
    expect(registroSupabaseActivo()).toBeNull();
  });

  it("el registro en memoria cumple el mismo contrato", async () => {
    const m = new RegistroEnMemoria();
    const c = { telefono: "5491155550001", negocioId: "a", nombre: "A", fecha: ahora.toISOString() };
    expect(await m.insertarContacto(c)).toBe("ok");
    expect(await m.insertarContacto(c)).toBe("duplicado");
    expect(await m.contactosEntre(diaUTC(ahora).desde, diaUTC(ahora).hasta)).toBe(1);
    m.vaciar();
    expect(await m.contactos([c.telefono])).toEqual([]);
  });
});
