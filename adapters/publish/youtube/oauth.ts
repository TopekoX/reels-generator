/**
 * Google OAuth 2.0 for installed apps: loopback redirect with PKCE (S256).
 * Per https://developers.google.com/identity/protocols/oauth2/native-app (read 2026-12-09): custom URI schemes and
 * copy/paste are no longer supported; the loopback address is the recommended flow; client_secret is optional.
 */
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import { httpRequest, type Http } from "../../http.ts";

export const YOUTUBE_UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";
/** Needed for videos.list (statistics of the owner's videos). youtube.upload is not on that method's list of scopes. */
export const YOUTUBE_READONLY_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";

export type OAuthEndpoints = { authorize: string; token: string; revoke: string };
export const GOOGLE_OAUTH: OAuthEndpoints = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
};

const b64url = (b: Buffer) => b.toString("base64url");

export const pkce = (): { verifier: string; challenge: string } => {
  const verifier = b64url(randomBytes(48)); // 64 characters, within the 43-128 allowed
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
};

export const authUrl = (e: OAuthEndpoints, p: { clientId: string; redirectUri: string; scope: string; state: string; challenge: string }): string => {
  const url = new URL(e.authorize);
  url.search = new URLSearchParams({ client_id: p.clientId, redirect_uri: p.redirectUri, response_type: "code", scope: p.scope, state: p.state, code_challenge: p.challenge, code_challenge_method: "S256" }).toString();
  return url.toString();
};

const form = async (http: Http, url: string, fields: Record<string, string | undefined>) => {
  const body = new URLSearchParams(Object.entries(fields).filter((e): e is [string, string] => e[1] !== undefined)).toString();
  const res = await http({ url, method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(Buffer.byteLength(body)) }, body: Buffer.from(body) });
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(res.body.toString("utf8"));
  } catch {
    /* not JSON */
  }
  return { status: res.status, json };
};

/** Error text from Google's token endpoint; never includes a token. */
const describe = (json: Record<string, unknown>, status: number) => `${String(json.error ?? `HTTP ${status}`)}${json.error_description ? `: ${String(json.error_description)}` : ""}`;

type Creds = { clientId: string; clientSecret?: string; endpoints?: OAuthEndpoints; http?: Http };

export const exchangeCode = async (c: Creds & { code: string; verifier: string; redirectUri: string }): Promise<{ refreshToken: string; accessToken: string; scope: string }> => {
  const { status, json } = await form(c.http ?? httpRequest, (c.endpoints ?? GOOGLE_OAUTH).token, {
    client_id: c.clientId, client_secret: c.clientSecret, code: c.code, code_verifier: c.verifier, grant_type: "authorization_code", redirect_uri: c.redirectUri,
  });
  if (status !== 200) throw new Error(`Google menolak kode otorisasi (${describe(json, status)})`);
  if (typeof json.refresh_token !== "string" || typeof json.access_token !== "string") throw new Error("Google tidak mengembalikan refresh token; coba login ulang");
  return { refreshToken: json.refresh_token, accessToken: json.access_token, scope: String(json.scope ?? "") };
};

export const refreshAccessToken = async (c: Creds & { refreshToken: string }): Promise<string> => {
  const { status, json } = await form(c.http ?? httpRequest, (c.endpoints ?? GOOGLE_OAUTH).token, {
    client_id: c.clientId, client_secret: c.clientSecret, grant_type: "refresh_token", refresh_token: c.refreshToken,
  });
  if (status === 200 && typeof json.access_token === "string") return json.access_token;
  if (json.error === "invalid_grant") throw new Error("izin akses kedaluwarsa atau dicabut (invalid_grant); jalankan login ulang");
  throw new Error(`gagal menyegarkan token akses (${describe(json, status)})`);
};

/** Per the docs, revoking removes the scopes granted to the whole project, for every client under it. */
export const revokeToken = async (c: { token: string; endpoints?: OAuthEndpoints; http?: Http }): Promise<void> => {
  const url = `${(c.endpoints ?? GOOGLE_OAUTH).revoke}?token=${encodeURIComponent(c.token)}`;
  const res = await (c.http ?? httpRequest)({ url, method: "POST", headers: { "Content-Length": "0" } });
  if (res.status !== 200) throw new Error(`pencabutan token ditolak (HTTP ${res.status})`);
};

/** Opens a loopback listener, hands the sign-in address to `onUrl`, and waits for Google to redirect back. */
export const loginWithLoopback = async (c: Creds & { scope: string; onUrl: (url: string) => void; timeoutMs?: number }): Promise<{ refreshToken: string; scope: string }> => {
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(24));
  const server = http.createServer();
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const redirectUri = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    const code = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("login tidak selesai dalam batas waktu")), c.timeoutMs ?? 300_000);
      server.on("request", (req, res) => {
        const q = new URL(req.url ?? "/", redirectUri).searchParams;
        const page = (status: number, text: string) => {
          res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(text);
        };
        if (!q.has("code") && !q.has("error")) return page(404, "Bukan alamat callback.");
        // The state ties the answer to the request that was started here.
        if (q.get("state") !== state) return page(400, "State tidak cocok; permintaan diabaikan.");
        clearTimeout(timer);
        if (q.has("error")) {
          page(200, "Login dibatalkan. Anda boleh menutup halaman ini.");
          return reject(new Error(`login ditolak: ${q.get("error")}`));
        }
        page(200, "Login berhasil. Anda boleh menutup halaman ini.");
        resolve(q.get("code")!);
      });
      c.onUrl(authUrl(c.endpoints ?? GOOGLE_OAUTH, { clientId: c.clientId, redirectUri, scope: c.scope, state, challenge }));
    });
    const tokens = await exchangeCode({ ...c, code, verifier, redirectUri });
    return { refreshToken: tokens.refreshToken, scope: tokens.scope };
  } finally {
    server.closeAllConnections();
    server.close();
  }
};
