"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { updateReviewLinkSetting, type ActionResult } from "@/app/actions/settings";
import { Button } from "@/components/ui/button";
import { CheckCircle2, ExternalLink, Star } from "lucide-react";

/**
 * Where the QR menu's "Review us" button sends a guest — usually the restaurant's Google
 * review page. Empty hides the button. Its own card and action, like Currency.
 */
export function ReviewLinkClient({ url }: { url: string | null }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(updateReviewLinkSetting, null);
  const [value, setValue] = useState(url ?? "");
  // Follow the saved value when it changes underneath us.
  const [savedUrl, setSavedUrl] = useState(url);
  if (savedUrl !== url) {
    setSavedUrl(url);
    setValue(url ?? "");
  }

  const saved = state !== null && "ok" in state;
  const router = useRouter();
  useEffect(() => {
    if (saved) router.refresh();
  }, [state, saved, router]);
  const errored = state !== null && "error" in state;

  return (
    <form
      action={action}
      className="rounded-xl border px-5 py-5 max-w-lg"
      style={{ background: "var(--color-canvas)", borderColor: "var(--color-hairline)" }}
    >
      <p className="text-sm font-medium mb-1 flex items-center gap-2" style={{ color: "var(--color-ink)" }}>
        <Star size={15} /> Google review link
      </p>
      <p className="text-xs mb-4" style={{ color: "var(--color-ink-mute)" }}>
        Guests see a &lsquo;Review us&rsquo; button on the QR menu that opens this link. Leave
        empty to hide it.
      </p>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs" style={{ color: "var(--color-ink-mute)" }}>
          Review page link
        </span>
        <input
          type="url"
          name="review_url"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="https://g.page/r/…/review"
          maxLength={500}
          className="h-9 w-full rounded-lg border px-3 text-sm"
          style={{
            borderColor: "var(--color-hairline-input)",
            color: "var(--color-ink)",
            background: "var(--color-canvas)",
          }}
        />
      </label>
      <p className="text-xs mt-2" style={{ color: "var(--color-ink-mute)" }}>
        In Google Business Profile, open &lsquo;Ask for reviews&rsquo; and copy the link.
      </p>

      <div className="flex items-center gap-3 mt-5 flex-wrap">
        <Button type="submit" variant="primary" disabled={pending || value.trim() === (url ?? "")}>
          {pending ? "Saving…" : value.trim() === "" && url ? "Remove link" : "Save link"}
        </Button>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm inline-flex items-center gap-1.5"
            style={{ color: "var(--color-primary)" }}
          >
            Test link <ExternalLink size={13} />
          </a>
        )}
        {saved && (
          <span className="text-sm flex items-center gap-1.5" style={{ color: "var(--color-success)" }}>
            <CheckCircle2 size={15} /> Saved
          </span>
        )}
        {errored && (
          <span className="text-sm" style={{ color: "var(--color-ruby)" }}>
            {(state as { error: string }).error}
          </span>
        )}
      </div>
    </form>
  );
}
