"use client";

import { useEffect, useState } from "react";

/**
 * A countdown cannot be server-rendered. It is derived from `Date.now()`, so the
 * server's answer is already stale by the time the browser hydrates, and React
 * refuses to reconcile the two. So this is null until we're on the client, where
 * "now" means now, and it re-ticks every minute after that.
 */
export function useNow(everyMs = 60_000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}
