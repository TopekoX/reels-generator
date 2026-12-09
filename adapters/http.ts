/** Minimal HTTP client over node:http(s): streaming bodies, an idle timeout, and no hidden retries. */
import http from "node:http";
import https from "node:https";
import type { Readable } from "node:stream";

export type HttpRequest = { url: string; method: string; headers?: Record<string, string>; body?: Buffer | Readable; timeoutMs?: number };
export type HttpResponse = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };
export type Http = (request: HttpRequest) => Promise<HttpResponse>;

/** The connection failed or timed out. The server may or may not have acted on the request. */
export class NetworkError extends Error {}

export const httpRequest: Http = ({ url, method, headers = {}, body, timeoutMs = 60_000 }) =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === "https:" ? https : http;
    const req = client.request(target, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", (e) => reject(new NetworkError(`koneksi terputus: ${e.message}`)));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`tidak ada aktivitas selama ${Math.round(timeoutMs / 1000)} detik`)));
    req.on("error", (e) => reject(new NetworkError(`permintaan gagal: ${e.message}`)));
    if (body === undefined) req.end();
    else if (Buffer.isBuffer(body)) req.end(body);
    else {
      body.on("error", (e) => req.destroy(e));
      body.pipe(req);
    }
  });
