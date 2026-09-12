/** Only allow same-origin relative paths after login. */
export function safeInternalPath(from: string | undefined): string | null {
  if (!from || !from.startsWith("/") || from.startsWith("//")) return null;
  return from;
}
