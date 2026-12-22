"use client";

/**
 * 2026-12-22: fetch para la lista activa de reparaciones que recuerda la
 * última versión recibida (encabezado X-Repairs-Version) y la manda en la
 * siguiente petición. Si nada cambió, el servidor responde 204 sin cuerpo y
 * sin leer la tabla en Supabase, y aquí devolvemos los datos guardados.
 *
 * Se usa un encabezado propio en vez de ETag/If-None-Match porque en
 * producción el If-None-Match nunca coincidía (Vercel maneja el ETag).
 */
export function createVersionedFetcher<T>() {
  const cache = new Map<string, { version: string; data: T }>();

  return async function fetchVersioned(url: string): Promise<T> {
    const prev = cache.get(url);
    const res = await fetch(url, {
      cache: "no-store",
      headers: prev ? { "X-Repairs-Version": prev.version } : undefined,
    });
    if (res.status === 204 && prev) return prev.data;
    if (res.status === 204) throw new Error("204 sin datos guardados: " + url);
    const data: T = await res.json();
    const version = res.headers.get("X-Repairs-Version");
    if (res.ok && version) cache.set(url, { version, data });
    else cache.delete(url);
    return data;
  };
}
