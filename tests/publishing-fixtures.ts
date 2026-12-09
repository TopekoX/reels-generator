/** Shared by the publishing and scheduling tests: a local stand-in for YouTube plus an approved render. */
import http from "node:http";
import path from "node:path";
import { afterEach } from "vitest";
import { createYoutubeAdapter } from "../adapters/publish/youtube";
import { generateKey } from "../core/crypto";
import { prepareRender, runRender } from "../core/production/pipeline";
import { loginAccount, type PublishingDeps } from "../core/publishing/run";
import { approveRender } from "../core/review/approval";
import { runQc } from "../core/review/qc";
import { createPublishingRepo } from "../db/publishing";
import { ready } from "./studio-fixtures";

export type Behavior = { dropAfter?: number; dropResponse?: boolean; expire?: boolean; status?: number; wrongPrivacy?: string };

export const fakeYoutube = async () => {
  const videos: { id: string; body: Buffer; meta: Record<string, any> }[] = [];
  const sessions = new Map<string, { size: number; received: Buffer; meta: Record<string, any>; video?: (typeof videos)[number] }>();
  const log: string[] = [];
  const state = { behavior: {} as Behavior, logins: 0, refreshes: 0, revoked: 0, stats: { viewCount: "10", likeCount: "2" } as Record<string, string>, metricsStatus: 200, grantReadonly: false };
  const read = (req: http.IncomingMessage, limit = Infinity) =>
    new Promise<Buffer>((resolve) => {
      const chunks: Buffer[] = [];
      let n = 0;
      req.on("data", (c: Buffer) => {
        const take = c.subarray(0, Math.max(0, limit - n));
        chunks.push(take);
        n += take.length;
        if (n >= limit) resolve(Buffer.concat(chunks));
      });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("close", () => resolve(Buffer.concat(chunks)));
    });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    log.push(`${req.method} ${url.pathname}${req.headers["content-range"] ? ` ${req.headers["content-range"]}` : ""}`);
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/token") {
      const form = new URLSearchParams((await read(req)).toString());
      if (form.get("grant_type") === "authorization_code") {
        state.logins++;
        if (!form.get("code_verifier")) return json(400, { error: "invalid_request" });
        return json(200, { access_token: "access-1", refresh_token: "refresh-SECRET-1", scope: `https://www.googleapis.com/auth/youtube.upload${state.grantReadonly ? " https://www.googleapis.com/auth/youtube.readonly" : ""}` });
      }
      state.refreshes++;
      return form.get("refresh_token") === "refresh-SECRET-1" ? json(200, { access_token: "access-2" }) : json(400, { error: "invalid_grant" });
    }
    if (url.pathname === "/revoke") {
      state.revoked++;
      return json(200, {});
    }
    if (url.pathname === "/youtube/v3/videos") {
      if (state.metricsStatus !== 200) return json(state.metricsStatus, { error: { message: "insufficient scope" } });
      return json(200, url.searchParams.get("id") === "vid1" ? { items: [{ id: "vid1", statistics: state.stats }] } : { items: [] });
    }
    if (req.headers.authorization !== "Bearer access-2") return json(401, { error: { message: "bad token" } });
    if (url.pathname === "/upload/youtube/v3/videos") {
      const meta = JSON.parse((await read(req)).toString());
      const id = String(sessions.size + 1);
      sessions.set(id, { size: Number(req.headers["x-upload-content-length"]), received: Buffer.alloc(0), meta });
      return json(200, {}, { Location: `http://127.0.0.1:${(server.address() as any).port}/upload/session?upload_id=${id}` });
    }
    if (url.pathname === "/upload/session") {
      const s = sessions.get(url.searchParams.get("upload_id")!);
      const { behavior } = state;
      if (!s || behavior.expire) return json(404, { error: { message: "gone" } });
      const range = String(req.headers["content-range"] ?? "");
      const finished = () => json(201, { id: s.video!.id, status: { privacyStatus: behavior.wrongPrivacy ?? s.meta.status.privacyStatus } });
      if (range.startsWith("bytes */")) {
        if (s.video) return finished();
        return s.received.length ? json(308, {}, { Range: `bytes=0-${s.received.length - 1}` }) : json(308, {});
      }
      if (behavior.status) return json(behavior.status, { error: { errors: [{ reason: "forbidden" }], message: "no" } });
      const start = Number(/bytes (\d+)-/.exec(range)?.[1] ?? 0);
      if (start !== s.received.length) return json(400, { error: { message: "non-contiguous" } });
      const body = await read(req, behavior.dropAfter);
      s.received = Buffer.concat([s.received, body]);
      if (behavior.dropAfter !== undefined && s.received.length < s.size) return void req.socket.destroy();
      s.video = { id: `vid${videos.length + 1}`, body: s.received, meta: s.meta };
      videos.push(s.video);
      if (behavior.dropResponse) return void req.socket.destroy();
      return finished();
    }
    json(404, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  return { base, videos, log, state, close: () => (server.closeAllConnections(), server.close()) };
};

export const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((c) => c()));

export const key = generateKey();

export const publishing = async (extra: Record<string, unknown> = {}) => {
  const s = await ready({ settings: { accounts: [{ id: "yt-test", platform: "youtube", handle: "@uji" }], ...extra } });
  const yt = await fakeYoutube();
  closers.push(yt.close);
  const publications = createPublishingRepo(s.db);
  const adapter = createYoutubeAdapter({ clientId: "cid", oauth: { authorize: `${yt.base}/auth`, token: `${yt.base}/token`, revoke: `${yt.base}/revoke` }, uploadUrl: `${yt.base}/upload/youtube/v3/videos`, apiUrl: `${yt.base}/youtube/v3` });
  const deps: PublishingDeps = { review: s.reviewDeps, publications, adapters: { youtube: adapter }, config: s.settings, env: { TOKEN_ENCRYPTION_KEY: key } };
  const { render } = await prepareRender(1, s.deps);
  await runRender(render.id, {}, s.deps);
  const approve = async () => {
    await runQc(render.id, s.reviewDeps);
    await approveRender(render.id, { aiDisclosure: true, manualChecked: true, acceptWarnings: true }, s.reviewDeps);
  };
  const signIn = (options?: { analytics?: boolean }) => {
    yt.state.grantReadonly = !!options?.analytics;
    return loginAccount("yt-test", (url) => void fetch(`${new URL(url).searchParams.get("redirect_uri")}/?code=abc&state=${new URL(url).searchParams.get("state")}`), deps, options);
  };
  const ask = { renderId: render.id, accountId: "yt-test", privacy: "private", madeForKids: "no" };
  return { ...s, yt, deps, publications, id: render.id, approve, signIn, ask, video: () => path.join(s.root, s.renders.get(render.id)!.dir!, "video.mp4") };
};

