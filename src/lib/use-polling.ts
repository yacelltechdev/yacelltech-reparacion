"use client";

import { DependencyList, useEffect, useRef } from "react";

/**
 * Ejecuta `fn` cada `intervalMs` mientras la pestaña está visible.
 * Con la pestaña en segundo plano corre cada `hiddenIntervalMs`
 * (o nunca, si no se pasa). Al volver a la pestaña refresca de inmediato.
 * Evita llamadas solapadas.
 *
 * 2026-12-13: antes cada página tenía su propio setInterval que seguía
 * corriendo igual de rápido con la pestaña en segundo plano, y eso agotó
 * el tráfico (egress) del plan gratis de Supabase.
 */
export function usePolling(
  fn: () => unknown,
  intervalMs: number,
  deps: DependencyList = [],
  options: { immediate?: boolean; hiddenIntervalMs?: number } = {}
) {
  const { immediate = true, hiddenIntervalMs } = options;
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  useEffect(() => {
    let running = false;
    let lastRun = 0;
    const run = async (force = false) => {
      if (running) return;
      if (!force && document.visibilityState !== "visible") {
        if (!hiddenIntervalMs || Date.now() - lastRun < hiddenIntervalMs) return;
      }
      running = true;
      lastRun = Date.now();
      try {
        await fnRef.current();
      } finally {
        running = false;
      }
    };

    if (immediate) run(true);
    else lastRun = Date.now();
    const interval = setInterval(() => run(), intervalMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, immediate, hiddenIntervalMs, ...deps]);
}
