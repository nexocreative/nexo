// Algo por encima del maxDuration (60 s) de las rutas de IA.
const AI_TIMEOUT_MS = 65_000;

/**
 * fetch para las rutas de IA con tiempo máximo: si el servidor no contesta,
 * la promesa se rechaza en vez de dejar la pantalla en "Procesando…".
 */
export function aiFetch(url: "/api/voice" | "/api/ticket" | "/api/import", body: FormData) {
  return fetch(url, { method: "POST", body, signal: AbortSignal.timeout(AI_TIMEOUT_MS) });
}
