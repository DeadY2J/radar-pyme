/** Lo que la interfaz necesita de cada prospecto, listo para serializar. */
import { almacen as almacenGlobal, type Almacen } from "./almacen";
import { ciudades, limites, sectores } from "./config";
import { negocioDemoPorId } from "./fuentes/demo";
import { detallesDePlace } from "./fuentes/places";
import { ciudadPorId, modoDemo, sectorPorId } from "./busqueda";
import { leerIdFirmado } from "./enlace";
import { crearMensaje, type MensajeWhatsApp } from "./mensaje";
import { puntuar } from "./puntuacion";
import type { Prospecto } from "./tipos";

export type VistaProspecto = Prospecto & {
  urlDemo: string;
  mensaje: MensajeWhatsApp;
  contactadoEl: string | null;
  bloqueado: boolean;
};

export function urlDemo(origen: string, id: string): string {
  return `${origen}/demo/${encodeURIComponent(id)}`;
}

export function aVista(p: Prospecto, origen: string, almacen: Almacen = almacenGlobal): VistaProspecto {
  const url = urlDemo(origen, p.id);
  return {
    ...p,
    urlDemo: url,
    mensaje: crearMensaje(p, url, { demo: p.negocio.fuente === "demo" }),
    contactadoEl: almacen.contactadoEl(p.id),
    bloqueado: almacen.bloqueado(p),
  };
}

export function estadoContactos(ahora: Date = new Date(), almacen: Almacen = almacenGlobal) {
  return { hoy: almacen.contactosDelDia(ahora), tope: limites.maxContactosPorDia };
}

/**
 * Busca un prospecto en el almacén. Si no está (reinicio u otra instancia de Vercel):
 *  - en modo demo, reconstruye el negocio ficticio a partir de su id;
 *  - en modo real, si el id está firmado, vuelve a leer el negocio en Google Places.
 */
export async function prospectoPorId(
  id: string,
  almacen: Almacen = almacenGlobal,
  deps: { detalles?: typeof detallesDePlace } = {},
): Promise<Prospecto | undefined> {
  const guardado = almacen.obtener(id);
  if (guardado) return guardado;
  if (modoDemo()) {
    const negocio = negocioDemoPorId(id, sectores, ciudades);
    return negocio ? almacen.guardar({ negocio, puntuacion: puntuar(negocio) }) : undefined;
  }
  const firmado = leerIdFirmado(id);
  if (!firmado) return undefined;
  const sector = sectorPorId(firmado.sectorId);
  const ciudad = ciudadPorId(firmado.ciudadId);
  if (!sector || !ciudad) return undefined;
  try {
    const negocio = await (deps.detalles ?? detallesDePlace)(firmado.placeId, sector, ciudad);
    return negocio ? almacen.guardar({ negocio, puntuacion: puntuar(negocio) }, id) : undefined;
  } catch {
    return undefined;
  }
}
