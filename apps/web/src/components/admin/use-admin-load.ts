"use client";

import { useEffect, useEffectEvent } from "react";

/** Start the initial admin request again if its resource key changes. */
export function useAdminLoad(load: (signal: AbortSignal) => Promise<void>, key?: string) {
  const loadLatest = useEffectEvent(load);
  useEffect(() => {
    const controller = new AbortController();
    void loadLatest(controller.signal).catch(error => {
      if (!controller.signal.aborted) console.error("[admin] Initial request failed", error);
    });
    return () => controller.abort();
  }, [key]);
}
