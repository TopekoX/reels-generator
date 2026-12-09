/**
 * Analytics from what the platform actually returns for the owner's video. No estimates, no derived rates,
 * no filling of missing fields. If the account lacks the permission or the platform has no metrics, the report says so.
 */
import type { AnalyticsRepo, Snapshot } from "../../db/analytics.ts";
import type { PublishingDeps } from "../publishing/run.ts";
import { decrypt } from "../crypto.ts";

export type AnalyticsDeps = { analytics: AnalyticsRepo; publishing: PublishingDeps; now?: () => number };

export type CollectResult = {
  collected: number[];
  skipped: number[];
  unavailable: { publicationId: number; reason: string }[];
  errors: { publicationId: number; error: string }[];
};

export const MIN_INTERVAL_MS = 6 * 3_600_000;

export const collectAnalytics = async (deps: AnalyticsDeps, { minIntervalMs = MIN_INTERVAL_MS }: { minIntervalMs?: number } = {}): Promise<CollectResult> => {
  const { publications, adapters, env } = deps.publishing;
  const now = (deps.now ?? Date.now)();
  const out: CollectResult = { collected: [], skipped: [], unavailable: [], errors: [] };
  const accessTokens = new Map<string, string>();

  for (const pub of publications.list()) {
    if (pub.status !== "published" || !pub.platformVideoId) continue;
    const adapter = adapters[pub.platform];
    if (!adapter?.metrics || !adapter.metricsScope) {
      out.unavailable.push({ publicationId: pub.id, reason: `${pub.platform} tidak menyediakan metrik lewat adapter ini` });
      continue;
    }
    const stored = publications.token(pub.accountId);
    if (!stored) {
      out.unavailable.push({ publicationId: pub.id, reason: `akun ${pub.accountId} belum login` });
      continue;
    }
    if (!stored.scope.split(/\s+/).includes(adapter.metricsScope)) {
      out.unavailable.push({ publicationId: pub.id, reason: `izin baca metrik belum diberikan; jalankan "publish login ${pub.accountId} --analytics"` });
      continue;
    }
    const [last] = deps.analytics.latest(pub.id, 1);
    if (last && now - last.fetchedAt < minIntervalMs) {
      out.skipped.push(pub.id);
      continue;
    }
    try {
      let token = accessTokens.get(pub.accountId);
      if (!token) {
        token = await adapter.accessToken(decrypt(stored.refreshToken, env.TOKEN_ENCRYPTION_KEY));
        accessTokens.set(pub.accountId, token);
      }
      const metrics = await adapter.metrics({ accessToken: token, videoId: pub.platformVideoId });
      deps.analytics.add(pub.id, pub.platform, metrics, now);
      out.collected.push(pub.id);
    } catch (e) {
      out.errors.push({ publicationId: pub.id, error: (e as Error).message });
    }
  }
  return out;
};

export type ReportRow = { publicationId: number; platform: string; url: string | null; renderId: number; latest?: Snapshot; previous?: Snapshot };

export const analyticsReport = (deps: AnalyticsDeps): ReportRow[] =>
  deps.publishing.publications
    .list()
    .filter((p) => p.status === "published")
    .map((p) => {
      const [latest, previous] = deps.analytics.latest(p.id, 2);
      return { publicationId: p.id, platform: p.platform, url: p.platformUrl, renderId: p.renderId, latest, previous };
    });
