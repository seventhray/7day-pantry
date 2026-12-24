/**
 * A web address that can be opened, or null. What only looks like one (a bad port, a space) must not stop the screen
 * that shows it.
 */
export function linkOf(s: string, http = false): URL | null {
  if (/\s/.test(s.trim())) return null;
  try {
    const u = new URL(s.trim());
    return (u.protocol === "https:" || (http && u.protocol === "http:")) && u.hostname ? u : null;
  } catch {
    return null;
  }
}
