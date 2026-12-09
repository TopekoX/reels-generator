/**
 * YouTube Data API v3 `videos.insert` through the resumable upload protocol.
 * Sources (read 2026-12-09): developers.google.com/youtube/v3/docs/videos/insert and
 * developers.google.com/youtube/v3/guides/using_resumable_upload_protocol.
 *
 * Duplicate safety: the session address is handed to `onSession` BEFORE any byte is sent. After an interruption the
 * same session is asked how much it has (PUT with `Content-Range: bytes * /TOTAL`); a finished upload answers with
 * its original response, so the video is recovered instead of uploaded again. Only a 404 (expired session) leaves
 * the outcome unknown.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { httpRequest, NetworkError, type Http, type HttpResponse } from "../../http.ts";
import { PermanentError, RetryableError, SessionExpiredError, type UploadResult } from "../types.ts";

export const YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos";
/** The documented "resumable" statuses for the final response. */
const RESUMABLE = new Set([500, 502, 503, 504]);

export type YoutubeVideoBody = {
  snippet: { title: string; description: string };
  status: { privacyStatus: string; selfDeclaredMadeForKids: boolean; containsSyntheticMedia: boolean };
};

const apiError = (res: HttpResponse): string => {
  try {
    const e = (JSON.parse(res.body.toString("utf8")) as { error?: { message?: string; errors?: { reason?: string }[] } }).error;
    return `HTTP ${res.status}${e?.errors?.[0]?.reason ? ` ${e.errors[0].reason}` : ""}${e?.message ? `: ${e.message}` : ""}`;
  } catch {
    return `HTTP ${res.status}`;
  }
};

const parseVideo = (res: HttpResponse): { id: string; privacy: string | null } => {
  try {
    const v = JSON.parse(res.body.toString("utf8")) as { id?: unknown; status?: { privacyStatus?: unknown } };
    if (typeof v.id === "string" && v.id) return { id: v.id, privacy: typeof v.status?.privacyStatus === "string" ? v.status.privacyStatus : null };
  } catch {
    /* fall through */
  }
  throw new RetryableError("YouTube menjawab selesai tetapi tanpa ID video; cek ulang sesi sebelum mengunggah lagi");
};

export const uploadVideo = async ({
  accessToken,
  file,
  body,
  sessionUri,
  onSession,
  uploadUrl = YOUTUBE_UPLOAD_URL,
  http = httpRequest,
  mime = "video/mp4",
}: {
  accessToken: string;
  file: string;
  body: YoutubeVideoBody;
  sessionUri?: string | null;
  onSession: (sessionUri: string, bytesTotal: number) => void | Promise<void>;
  uploadUrl?: string;
  http?: Http;
  mime?: string;
}): Promise<UploadResult & { id: string }> => {
  const size = (await stat(file)).size;
  if (size === 0) throw new PermanentError("file video kosong");
  const auth = { Authorization: `Bearer ${accessToken}` };
  const origin = new URL(uploadUrl).origin;
  const send = async (request: Parameters<Http>[0]): Promise<HttpResponse> => {
    try {
      return await http(request);
    } catch (e) {
      if (e instanceof NetworkError) throw new RetryableError(e.message);
      throw e;
    }
  };
  const done = (res: HttpResponse): UploadResult & { id: string } => {
    const v = parseVideo(res);
    return { id: v.id, videoId: v.id, url: `https://www.youtube.com/watch?v=${v.id}`, privacy: v.privacy };
  };
  const fail = (res: HttpResponse, what: string): never => {
    if (res.status === 401) throw new PermanentError(`${what}: autentikasi ditolak (${apiError(res)}); jalankan login ulang`);
    if (RESUMABLE.has(res.status)) throw new RetryableError(`${what}: ${apiError(res)}`);
    throw new PermanentError(`${what}: ${apiError(res)}`);
  };

  let session = sessionUri ?? null;
  if (session && new URL(session).origin !== origin) throw new PermanentError("alamat sesi unggah tersimpan bukan milik YouTube; sesi diabaikan");

  // 1. A new session: nothing exists on the platform until bytes arrive, so failing here is safe to repeat.
  if (!session) {
    const json = Buffer.from(JSON.stringify(body));
    const res = await send({
      url: `${uploadUrl}?uploadType=resumable&part=${encodeURIComponent("snippet,status")}`,
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json; charset=UTF-8", "Content-Length": String(json.length), "X-Upload-Content-Length": String(size), "X-Upload-Content-Type": mime },
      body: json,
    });
    if (res.status !== 200) fail(res, "membuka sesi unggah");
    const location = res.headers.location;
    if (!location) throw new PermanentError("YouTube tidak memberi alamat sesi unggah");
    if (new URL(location).origin !== origin) throw new PermanentError("alamat sesi unggah bukan milik YouTube; ditolak");
    session = location;
    await onSession(session, size);
  }

  // 2. A session from an earlier attempt: ask what it has. This may also return the finished result.
  let start = 0;
  if (sessionUri) {
    const res = await send({ url: session, method: "PUT", headers: { ...auth, "Content-Length": "0", "Content-Range": `bytes */${size}` } });
    if (res.status === 200 || res.status === 201) return done(res);
    if (res.status === 404) throw new SessionExpiredError("sesi unggah sudah kedaluwarsa; tidak diketahui apakah video sempat dibuat");
    if (res.status !== 308) fail(res, "memeriksa sesi unggah");
    const range = /bytes=\d+-(\d+)/.exec(String(res.headers.range ?? ""));
    start = range ? Number(range[1]) + 1 : 0;
  }

  // 3. Send what the platform does not have yet.
  const headers: Record<string, string> = { ...auth, "Content-Length": String(size - start), "Content-Type": mime };
  if (start > 0) headers["Content-Range"] = `bytes ${start}-${size - 1}/${size}`;
  const res = await send({ url: session, method: "PUT", headers, body: createReadStream(file, { start }) });
  if (res.status === 200 || res.status === 201) return done(res);
  if (res.status === 404) throw new SessionExpiredError("sesi unggah sudah kedaluwarsa; tidak diketahui apakah video sempat dibuat");
  if (res.status === 308) throw new RetryableError("unggahan belum lengkap; jalankan lagi untuk melanjutkan");
  return fail(res, "mengunggah video");
};
