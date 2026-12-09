/**
 * This device's push endpoint, or null when it has none (or the browser can't say).
 *
 * Never throws and never waits on `serviceWorker.ready` (which hangs forever without a
 * worker) — it runs on the sign-out button, and nothing may stand between a person and
 * signing out.
 */
export async function currentPushEndpoint(): Promise<string | null> {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    return sub?.endpoint ?? null;
  } catch {
    return null;
  }
}
