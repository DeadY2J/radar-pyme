/**
 * Ids firmados para los negocios reales: g.<sector>.<ciudad>.<placeId>.<firma>
 *
 * El id viaja en el enlace de la demo y basta para reconstruirla en cualquier
 * instancia del servidor (Vercel no comparte memoria entre instancias). La firma
 * HMAC impide fabricar enlaces a otros negocios y gastar la cuota de Google.
 * La clave se deriva de RADAR_TOKEN: si se cambia el token, los enlaces viejos dejan de valer.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const PATRON = /^g\.([a-z0-9-]{1,40})\.([a-z0-9-]{1,40})\.([A-Za-z0-9_-]{10,300})\.([A-Za-z0-9_-]{22})$/;

function secreto(): string | null {
  const t = process.env.RADAR_TOKEN?.trim();
  return t && t.length >= 16 ? `radar-demo:${t}` : null;
}

function firma(datos: string, clave: string): string {
  return createHmac("sha256", clave).update(datos).digest("base64url").slice(0, 22);
}

/** Devuelve el id firmado, o null si no hay RADAR_TOKEN o el place id no es válido. */
export function firmarId(sectorId: string, ciudadId: string, placeId: string): string | null {
  const clave = secreto();
  if (!clave) return null;
  const base = `g.${sectorId}.${ciudadId}.${placeId}`;
  const id = `${base}.${firma(base, clave)}`;
  return PATRON.test(id) ? id : null;
}

export type IdFirmado = { sectorId: string; ciudadId: string; placeId: string };

export function leerIdFirmado(id: string): IdFirmado | null {
  const clave = secreto();
  const m = PATRON.exec(id);
  if (!clave || !m) return null;
  const [, sectorId, ciudadId, placeId, recibida] = m;
  const esperada = firma(`g.${sectorId}.${ciudadId}.${placeId}`, clave);
  if (!timingSafeEqual(Buffer.from(recibida), Buffer.from(esperada))) return null;
  return { sectorId, ciudadId, placeId };
}
