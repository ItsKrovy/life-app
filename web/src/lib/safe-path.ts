/** Return to an app page, never another origin, the login flow or an API. */
export function safeInternalPath(from: string | undefined): string | null {
  if (!from?.startsWith("/") || from.startsWith("//") || /[\\\p{Cc}\s]/u.test(from)) return null;
  const url = new URL(from, "https://life.invalid");
  // Dot segments can normalize into a network path or a sign-in loop.
  if (/^\/(?:\/|(?:login|api|_serverFn)(?:\/|$))/iu.test(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}
