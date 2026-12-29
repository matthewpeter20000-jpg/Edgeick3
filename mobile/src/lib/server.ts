/**
 * Check and tidy the server address typed in Settings.
 * Plain http is allowed only for addresses on your own network, because the access token and
 * your queue would otherwise cross the internet unencrypted.
 */
export function readServerUrl(text: string): { url: string } | { error: string } {
  const raw = text.trim().replace(/\/+$/, "");
  if (!raw) return { error: "Enter the address of your EdgePick server." };
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `${isLocal(raw.split(/[:/]/)[0]!) ? "http" : "https"}://${raw}`;
  const m = /^(https?):\/\/([a-z0-9.-]+)(:\d{1,5})?(\/[^\s?#]*)?$/i.exec(withScheme);
  if (!m) return { error: "That does not look like a web address. Example: https://edgepick.example.com" };
  const host = m[2]!.toLowerCase();
  if (m[1]!.toLowerCase() === "http" && !isLocal(host)) {
    return { error: "Use https:// for a server on the internet. http:// only works on your own network." };
  }
  return { url: `${m[1]!.toLowerCase()}://${host}${m[3] ?? ""}${m[4] ?? ""}` };
}

function isLocal(host: string): boolean {
  return (
    host === "localhost" ||
    host.endsWith(".local") ||
    /^127\.\d+\.\d+\.\d+$/.test(host) ||
    /^10\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host)
  );
}
