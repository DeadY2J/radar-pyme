import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Almacen } from "@/radar/almacen";
import { buscar } from "@/radar/busqueda";
import { ciudades, sectores } from "@/radar/config";
import { firmarId, leerIdFirmado } from "@/radar/enlace";
import { CAMPOS_DETALLE, detallesDePlace, ErrorFuente } from "@/radar/fuentes/places";
import { negociosDemo } from "@/radar/fuentes/demo";
import { prospectoPorId } from "@/radar/vista";
import type { Negocio } from "@/radar/tipos";

const fisio = sectores.find((s) => s.id === "fisioterapia")!;
const lima = ciudades.find((c) => c.id === "lima")!;
const PLACE = "ChIJN1t_tDeuEmsRUsoyG83frY4";
const entorno = { ...process.env };

beforeEach(() => {
  process.env.GOOGLE_PLACES_API_KEY = "clave-de-prueba";
  process.env.RADAR_TOKEN = "un-token-largo-de-prueba";
});
afterEach(() => {
  process.env = { ...entorno };
});

const real = (n: Partial<Negocio> = {}): Negocio => ({ ...negociosDemo(fisio, lima)[0], fuente: "google", id: `google-${PLACE}`, ...n });

describe("ids firmados de negocios reales", () => {
  it("firma y lee el id, y rechaza cualquier alteración", () => {
    const id = firmarId("fisioterapia", "lima", PLACE)!;
    expect(id).toMatch(/^g\.fisioterapia\.lima\.ChIJ[\w-]+\.[\w-]{22}$/);
    expect(leerIdFirmado(id)).toEqual({ sectorId: "fisioterapia", ciudadId: "lima", placeId: PLACE });
    expect(leerIdFirmado(id.replace(PLACE, "ChIJotroNegocio123"))).toBeNull();
    expect(leerIdFirmado(id.replace(".lima.", ".bogota."))).toBeNull();
    expect(leerIdFirmado(id.slice(0, -1) + (id.endsWith("A") ? "B" : "A"))).toBeNull();
    expect(leerIdFirmado("g.fisioterapia.lima.x.y")).toBeNull();
  });

  it("si cambia RADAR_TOKEN los enlaces viejos dejan de valer, y sin token no se firma", () => {
    const id = firmarId("fisioterapia", "lima", PLACE)!;
    process.env.RADAR_TOKEN = "otro-token-largo-distinto";
    expect(leerIdFirmado(id)).toBeNull();
    delete process.env.RADAR_TOKEN;
    expect(firmarId("fisioterapia", "lima", PLACE)).toBeNull();
  });

  it("la búsqueda real asigna ids firmados", async () => {
    const ps = await buscar("fisioterapia", "lima", { almacen: new Almacen(), fuente: async () => [real()] });
    expect(leerIdFirmado(ps[0].id)?.placeId).toBe(PLACE);
  });

  it("la demo de un negocio real se reconstruye en otra instancia (almacén vacío)", async () => {
    const id = firmarId("fisioterapia", "lima", PLACE)!;
    const detalles = vi.fn(async () => real({ nombre: "Fisio Larco" }));
    const p = await prospectoPorId(id, new Almacen(), { detalles });
    expect(p?.negocio.nombre).toBe("Fisio Larco");
    expect(p?.id).toBe(id);
    expect(detalles).toHaveBeenCalledWith(PLACE, fisio, lima);
  });

  it("un id sin firma válida no llama a Google", async () => {
    const detalles = vi.fn();
    expect(await prospectoPorId("g.fisioterapia.lima.ChIJinventado123.AAAAAAAAAAAAAAAAAAAAAA", new Almacen(), { detalles })).toBeUndefined();
    expect(detalles).not.toHaveBeenCalled();
  });

  it("si Google falla, la demo da 404 en vez de romper", async () => {
    const id = firmarId("fisioterapia", "lima", PLACE)!;
    const detalles = async () => { throw new ErrorFuente("caído"); };
    expect(await prospectoPorId(id, new Almacen(), { detalles })).toBeUndefined();
  });
});

describe("Place Details (respuesta simulada)", () => {
  it("pide el negocio con la clave en cabecera, field mask y caché de un día", async () => {
    const f = vi.fn(async (..._a: Parameters<typeof fetch>) =>
      new Response(JSON.stringify({ id: PLACE, displayName: { text: "Fisio Larco" }, businessStatus: "OPERATIONAL" }), { status: 200 }));
    const n = await detallesDePlace(PLACE, fisio, lima, { clave: "SECRETA", fetch: f as unknown as typeof fetch });
    expect(n?.nombre).toBe("Fisio Larco");
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toBe(`https://places.googleapis.com/v1/places/${PLACE}?languageCode=es&regionCode=PE`);
    expect(String(url)).not.toContain("SECRETA");
    expect((init!.headers as Record<string, string>)["X-Goog-FieldMask"]).toBe(CAMPOS_DETALLE);
    expect(CAMPOS_DETALLE).not.toContain("places.");
    expect((init as { next?: { revalidate: number } }).next?.revalidate).toBe(86_400);
  });

  it("404 = el negocio ya no existe; otros errores no filtran la clave", async () => {
    const no = async () => new Response("", { status: 404 });
    expect(await detallesDePlace(PLACE, fisio, lima, { clave: "k", fetch: no as unknown as typeof fetch })).toBeNull();
    const mal = async () => new Response("API key SECRETA invalid", { status: 403 });
    const e = await detallesDePlace(PLACE, fisio, lima, { clave: "SECRETA", fetch: mal as unknown as typeof fetch }).catch((x) => x);
    expect(e).toBeInstanceOf(ErrorFuente);
    expect(e.message).not.toContain("SECRETA");
  });
});
