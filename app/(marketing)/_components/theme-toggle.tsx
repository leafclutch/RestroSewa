"use client";

import { useEffect } from "react";
import { Moon, Sun } from "lucide-react";
import { THEME_KEY } from "../_content";

/**
 * Sun/moon button for the landing page. The page is dark unless the visitor picks light; the choice
 * is `data-theme` on the page root, kept in localStorage. Which icon shows is decided in CSS, so the
 * button is right on first paint without waiting for React.
 */
const root = () => document.querySelector<HTMLElement>("[data-landing-root]");

export function ThemeToggle({ className, sunClass, moonClass }: { className: string; sunClass: string; moonClass: string }) {
  // The inline script in page.tsx only runs on a full page load; this covers arriving by in-app link.
  useEffect(() => {
    try {
      if (localStorage.getItem(THEME_KEY) === "light") root()?.setAttribute("data-theme", "light");
    } catch {
      /* storage blocked: stay on the default */
    }
  }, []);

  // The other theme's captures are lazy. Fetch them as soon as the pointer or focus arrives, so they
  // are usually ready by the click.
  const warm = () => root()?.querySelectorAll<HTMLImageElement>('img[loading="lazy"]').forEach((i) => (i.loading = "eager"));

  const toggle = () => {
    const el = root();
    if (!el) return;
    const next = el.getAttribute("data-theme") === "light" ? "dark" : "light";
    el.setAttribute("data-theme", next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* storage blocked: the choice still applies to this visit */
    }
  };

  return (
    <button type="button" onClick={toggle} onPointerEnter={warm} onFocus={warm} aria-label="Switch between light and dark" title="Switch between light and dark" className={className}>
      <Sun size={19} strokeWidth={1.75} className={sunClass} aria-hidden />
      <Moon size={19} strokeWidth={1.75} className={moonClass} aria-hidden />
    </button>
  );
}
