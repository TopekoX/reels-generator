/**
 * Checks URLs the user hands to the research engine. The app itself never downloads them
 * (the LLM provider's web tools do); if local fetching is ever added it must also resolve
 * DNS and re-check every redirect.
 */
import { isIP } from "node:net";

const privateIpv4 = (host: string) => {
  const [a, b] = host.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
};

/** Returns the normalised URL or throws a readable error. */
export const checkPublicUrl = (value: string): string => {
  const url = URL.parse(value);
  if (!url || !/^https?:$/.test(url.protocol)) throw new Error(`bukan URL http(s): ${value}`);
  if (url.username || url.password) throw new Error("URL tidak boleh berisi username atau password");
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  const blocked =
    isIP(host) === 6 // IPv6 literals are not needed for public research links
      ? true
      : isIP(host) === 4
        ? privateIpv4(host)
        : !host.includes(".") || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host);
  if (blocked) throw new Error(`alamat lokal/privat tidak diizinkan: ${value}`);
  return url.href;
};
