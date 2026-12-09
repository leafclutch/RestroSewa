"use client";

import { useEffect } from "react";
import { subscribeToPush } from "@/app/actions/push";

/**
 * Keeps this device's push subscription pointed at whoever is signed in NOW.
 *
 * A device has exactly one push endpoint, and our row for it names the account that
 * last pressed "Enable notifications". Signing in as someone else never moved it — so a
 * phone where a waiter once enabled alerts kept receiving the WAITER's pushes after the
 * owner signed in on it: wrong tap targets (staff dashboard instead of the admin page),
 * and the owner's own alerts going nowhere.
 *
 * Mounted in both the admin and staff layouts. It only re-points an EXISTING
 * subscription on a device whose notification permission is already granted — it never
 * prompts and never creates one; turning alerts on stays an explicit choice.
 */
export function PushOwnerSync() {
  useEffect(() => {
    void (async () => {
      try {
        if (!window.isSecureContext) return;
        if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
        if (Notification.permission !== "granted") return;

        // getRegistration, not `.ready` — `.ready` never resolves without a worker.
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        if (!sub) return;

        const json = sub.toJSON();
        await subscribeToPush(
          { endpoint: sub.endpoint, p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
          navigator.userAgent
        );
      } catch (err) {
        // Best effort: the worst case is the old behaviour, never a broken page.
        console.error("[push] owner sync failed:", err);
      }
    })();
  }, []);

  return null;
}
