// Shared by the server page (reads it) and QrSplash (writes it). Plain module, no
// "use client", so the server component gets the real function, not a client reference.

/** Once per visit: a guest who orders again within this window doesn't replay the splash. */
export const SPLASH_COOKIE_MAX_AGE = 30 * 60; // seconds

/** Per restaurant. Slugs are URL-safe, but strip anything a cookie name can't hold. */
export function splashCookieName(slug: string): string {
  return `rs_splash_${slug.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}
