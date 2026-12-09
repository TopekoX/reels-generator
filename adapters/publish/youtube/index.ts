/** YouTube adapter. NOT verified with a real account: `verifiedWithRealAccount` stays false until that has been done. */
import type { Http } from "../../http.ts";
import type { Capabilities, PlatformAdapter } from "../types.ts";
import { httpRequest } from "../../http.ts";
import { GOOGLE_OAUTH, loginWithLoopback, refreshAccessToken, revokeToken, YOUTUBE_READONLY_SCOPE, YOUTUBE_UPLOAD_SCOPE, type OAuthEndpoints } from "./oauth.ts";
import { uploadVideo, YOUTUBE_UPLOAD_URL } from "./upload.ts";

export const YOUTUBE_CAPABILITIES: Capabilities = {
  platform: "youtube",
  verifiedWithRealAccount: false,
  scopes: [YOUTUBE_UPLOAD_SCOPE, `${YOUTUBE_READONLY_SCOPE} (opsional, hanya untuk analytics: publish login --analytics)`],
  privacyOptions: ["private", "unlisted", "public"],
  explicitChoices: ["privacy", "madeForKids"],
  limits: {
    title: "100 karakter, tanpa < >",
    description: "5000 karakter, tanpa < >",
    maxFileSize: "256 GiB",
    dailyUploads: "100 per proyek per hari secara bawaan (menurut dokumentasi resmi); 1 unit kuota per unggahan",
  },
  notes: [
    "Dokumentasi saat ini menyatakan proyek API yang belum diaudit tidak dipaksa privat; tetap periksa privacyStatus yang dikembalikan (dicatat di publikasi).",
    "Apakah video tampil sebagai Short ditentukan YouTube; aturannya tidak diverifikasi di sini.",
    "Masa berlaku refresh token untuk aplikasi berstatus Testing tidak ditemukan di halaman yang dibaca; bila login sering kedaluwarsa, periksa pengaturan layar persetujuan OAuth.",
    "Penjadwalan memakai penjadwal lokal (komputer harus menyala); status.publishAt tidak dipakai.",
    "Analytics: hanya videos.list part=statistics (viewCount, likeCount, commentCount) bila platform mengembalikannya. Kesegaran data dan ketersediaan statistik video privat tidak didokumentasikan.",
  ],
};

export const createYoutubeAdapter = ({
  clientId,
  clientSecret,
  oauth = GOOGLE_OAUTH,
  uploadUrl = YOUTUBE_UPLOAD_URL,
  apiUrl = "https://www.googleapis.com/youtube/v3",
  http,
}: {
  apiUrl?: string;
  clientId: string | undefined;
  clientSecret?: string;
  oauth?: OAuthEndpoints;
  uploadUrl?: string;
  http?: Http;
}): PlatformAdapter => {
  const creds = () => {
    if (!clientId) throw new Error("YOUTUBE_CLIENT_ID belum diisi di .env (klien OAuth jenis Desktop app dari Google Cloud Console)");
    return { clientId, clientSecret: clientSecret || undefined, endpoints: oauth, http };
  };
  return {
    platform: "youtube",
    capabilities: YOUTUBE_CAPABILITIES,
    metricsScope: YOUTUBE_READONLY_SCOPE,
    login: (onUrl, options) =>
      loginWithLoopback({ ...creds(), scope: options?.analytics ? `${YOUTUBE_UPLOAD_SCOPE} ${YOUTUBE_READONLY_SCOPE}` : YOUTUBE_UPLOAD_SCOPE, onUrl, timeoutMs: options?.timeoutMs }),
    async metrics({ accessToken, videoId }) {
      const res = await (http ?? httpRequest)({ url: `${apiUrl}/videos?part=statistics&id=${encodeURIComponent(videoId)}`, method: "GET", headers: { Authorization: `Bearer ${accessToken}` } });
      let json: { items?: { statistics?: Record<string, unknown> }[]; error?: { message?: string } } = {};
      try {
        json = JSON.parse(res.body.toString("utf8"));
      } catch {
        /* not JSON */
      }
      if (res.status !== 200) throw new Error(`videos.list ditolak (HTTP ${res.status}${json.error?.message ? `: ${json.error.message}` : ""})`);
      const item = json.items?.[0];
      if (!item) throw new Error("YouTube tidak mengembalikan video itu (dihapus, atau tidak terlihat oleh akun ini)");
      // Only numbers the platform returned; a missing field stays missing.
      const out: Record<string, number> = {};
      for (const key of ["viewCount", "likeCount", "commentCount"]) {
        const raw = item.statistics?.[key];
        if (typeof raw === "string" && /^\d+$/.test(raw)) out[key] = Number(raw);
      }
      return out;
    },
    accessToken: (refreshToken) => refreshAccessToken({ ...creds(), refreshToken }),
    revoke: (token) => revokeToken({ token, endpoints: oauth, http }),
    async upload({ accessToken, file, request, sessionUri, onSession }) {
      const result = await uploadVideo({
        accessToken,
        file,
        sessionUri,
        onSession,
        uploadUrl,
        http,
        body: {
          snippet: { title: request.title, description: request.description },
          status: { privacyStatus: request.privacy, selfDeclaredMadeForKids: request.madeForKids, containsSyntheticMedia: request.aiGenerated },
        },
      });
      return { videoId: result.videoId, url: result.url, privacy: result.privacy };
    },
  };
};
