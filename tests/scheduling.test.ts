/** Calendar, timezones, queue, bounded retry, restart recovery and analytics. The platform is a local stand-in. */
import { describe, expect, it } from "vitest";
import { collectAnalytics, analyticsReport } from "../core/analytics/collect";
import { createAnalyticsRepo } from "../db/analytics";
import { createSchedulingRepo } from "../db/scheduling";
import { addEntry, backoffMs, calendar, executeEntry, jobKey, rescheduleEntry, tick, type SchedulingDeps } from "../core/scheduling/run";
import { formatLocal, nextSlots, slotsBetween, zonedToUtc } from "../core/scheduling/time";
import { processNext } from "../worker/process";
import { publishing } from "./publishing-fixtures";

const TZ = "Asia/Jakarta";
const T0 = Date.parse("2026-12-09T00:00:00Z"); // Wednesday 07:00 in Jakarta

const scheduled = async (extra: Record<string, unknown> = {}) => {
  const p = await publishing({ schedule: { timezone: TZ, slots: [{ day: "wed", time: "19:00" }, { day: "fri", time: "12:00" }], ...extra } });
  let clock = T0;
  const schedule = createSchedulingRepo(p.db, () => clock);
  const analytics = createAnalyticsRepo(p.db, () => clock);
  const deps: SchedulingDeps = { schedule, jobs: p.jobs, publishing: p.deps, now: () => clock };
  const worker = { ...p.worker, scheduling: () => deps };
  await p.signIn();
  await p.approve();
  return { ...p, schedule, analytics, deps, worker, at: (ms: number) => void (clock = ms), now: () => clock };
};
const choices = { privacy: "private", madeForKids: "no" };

describe("timezones", () => {
  it("converts a project-timezone time to UTC and back", () => {
    expect(zonedToUtc("2026-12-09 19:00", "Asia/Jakarta").ms).toBe(Date.parse("2026-12-09T12:00:00Z"));
    expect(formatLocal(Date.parse("2026-12-09T12:00:00Z"), "Asia/Jakarta")).toBe("2026-12-09 19:00");
    expect(zonedToUtc("2026-07-01 09:00", "America/New_York").ms).toBe(Date.parse("2026-07-01T13:00:00Z")); // EDT
    expect(zonedToUtc("2026-12-01 09:00", "America/New_York").ms).toBe(Date.parse("2026-12-01T14:00:00Z")); // EST
  });
  it("refuses a time skipped by DST and takes the first of a repeated time", () => {
    expect(() => zonedToUtc("2026-03-08 02:30", "America/New_York")).toThrow("tidak ada");
    const r = zonedToUtc("2026-11-01 01:30", "America/New_York");
    expect(r).toEqual({ ms: Date.parse("2026-11-01T05:30:00Z"), ambiguous: true });
  });
  it("rejects malformed and impossible dates", () => {
    expect(() => zonedToUtc("besok", TZ)).toThrow("tidak valid");
    expect(() => zonedToUtc("2026-02-30 10:00", TZ)).toThrow("bukan tanggal yang valid");
  });
  it("slots keep their local time across a DST change", () => {
    const slots = [{ day: "sun" as const, time: "09:00" }];
    const march = slotsBetween(slots, "America/New_York", Date.parse("2026-03-01T00:00:00Z"), Date.parse("2026-03-20T00:00:00Z"));
    expect(march.map((ms) => formatLocal(ms, "America/New_York"))).toEqual(["2026-03-01 09:00", "2026-03-08 09:00", "2026-03-15 09:00"]);
    expect(march[1] - march[0]).toBe(7 * 86_400_000 - 3_600_000); // the week with the clock change is an hour shorter
  });
  it("skips taken slots", () => {
    const slots = [{ day: "wed" as const, time: "19:00" }];
    const first = nextSlots(slots, TZ, T0, 2);
    expect(nextSlots(slots, TZ, T0, 1, new Set([first[0]]))[0]).toBe(first[1]);
  });
});

describe("calendar", () => {
  it("adds entries at a local time or the next free slot, and shows them with free slots", async () => {
    const s = await scheduled();
    const a = await addEntry({ renderId: s.id, accountId: "yt-test", nextSlot: true, ...choices }, s.deps);
    expect(formatLocal(a.entry.scheduledFor, TZ)).toBe("2026-12-09 19:00");
    expect(a.entry).toMatchObject({ status: "scheduled", timezone: TZ });
    const days = calendar(10, undefined, s.deps);
    expect(days[0]).toMatchObject({ date: "2026-12-09", items: [{ kind: "entry", time: "19:00" }] });
    expect(days.flatMap((d) => d.items).filter((i) => i.kind === "slot").length).toBeGreaterThan(0);
  });
  it("refuses a past time, a missing time, both options, an unapproved render and a second schedule", async () => {
    const s = await scheduled();
    const base = { renderId: s.id, accountId: "yt-test", ...choices };
    await expect(addEntry({ ...base, at: "2026-12-08 10:00" }, s.deps)).rejects.toThrow("sudah lewat");
    await expect(addEntry(base, s.deps)).rejects.toThrow("tentukan waktu");
    await expect(addEntry({ ...base, at: "2026-12-10 10:00", nextSlot: true }, s.deps)).rejects.toThrow("pilih salah satu");
    await expect(addEntry({ ...base, privacy: undefined, at: "2026-12-10 10:00" }, s.deps)).rejects.toThrow("--privacy");
    await addEntry({ ...base, at: "2026-12-10 10:00" }, s.deps);
    await expect(addEntry({ ...base, at: "2026-12-11 10:00" }, s.deps)).rejects.toThrow("sudah punya jadwal aktif");
    s.review.revoke(s.id, "x");
    await expect(addEntry({ ...base, accountId: "yt-test", at: "2026-12-12 10:00" }, s.deps)).rejects.toThrow();
  });
  it("cancel frees the render for a new entry; reschedule moves it", async () => {
    const s = await scheduled();
    const { entry } = await addEntry({ renderId: s.id, accountId: "yt-test", at: "2026-12-10 10:00", ...choices }, s.deps);
    const moved = rescheduleEntry(entry.id, { at: "2026-12-11 11:00" }, s.deps);
    expect(formatLocal(moved.scheduledFor, TZ)).toBe("2026-12-11 11:00");
    s.schedule.cancel(entry.id);
    await expect(addEntry({ renderId: s.id, accountId: "yt-test", at: "2026-12-12 10:00", ...choices }, s.deps)).resolves.toBeDefined();
  });
});

describe("running due entries", () => {
  const entryAt = async (s: Awaited<ReturnType<typeof scheduled>>, at = "2026-12-09 19:00") => (await addEntry({ renderId: s.id, accountId: "yt-test", at, ...choices }, s.deps)).entry;

  it("does nothing before the time, then publishes once when due", async () => {
    const s = await scheduled();
    const e = await entryAt(s);
    expect(tick(s.deps).queued).toEqual([]);
    s.at(e.scheduledFor + 1000);
    expect(tick(s.deps).queued).toEqual([e.id]);
    expect(tick(s.deps).queued).toEqual([]); // no duplicate job
    await processNext(s.worker as never);
    expect(s.schedule.get(e.id)).toMatchObject({ status: "done", publicationId: 1 });
    expect(s.yt.videos).toHaveLength(1);
    tick(s.deps);
    expect(await processNext(s.worker as never)).toBeUndefined();
    expect(s.yt.videos).toHaveLength(1);
  });

  it("retries temporary failures with growing, bounded delays and then stops", async () => {
    const s = await scheduled({ slots: [], maxAttempts: 3 });
    const e = await entryAt(s);
    s.at(e.scheduledFor);
    s.yt.state.behavior = { status: 503 };
    for (const [attempt, wait] of [[1, backoffMs(1)], [2, backoffMs(2)]] as const) {
      tick(s.deps);
      await processNext(s.worker as never);
      const now = s.schedule.get(e.id)!;
      expect(now).toMatchObject({ status: "scheduled", attempts: attempt });
      expect(now.runAt).toBe(s.now() + wait);
      expect(tick(s.deps).queued).toEqual([]); // backoff not over
      s.at(now.runAt);
    }
    tick(s.deps);
    await processNext(s.worker as never);
    expect(s.schedule.get(e.id)).toMatchObject({ status: "failed", attempts: 3 });
    expect(s.schedule.get(e.id)!.lastError).toContain("batas 3 percobaan");
    expect(backoffMs(20)).toBe(2 * 3_600_000);
    expect(s.yt.videos).toHaveLength(0);
  });

  it("a retry after a cut connection resumes the same upload and creates one video", async () => {
    const s = await scheduled();
    const e = await entryAt(s);
    s.at(e.scheduledFor);
    s.yt.state.behavior = { dropResponse: true };
    tick(s.deps);
    await processNext(s.worker as never);
    expect(s.schedule.get(e.id)!.status).toBe("scheduled");
    s.yt.state.behavior = {};
    s.at(s.schedule.get(e.id)!.runAt);
    tick(s.deps);
    await processNext(s.worker as never);
    expect(s.schedule.get(e.id)!.status).toBe("done");
    expect(s.yt.videos).toHaveLength(1);
    expect(s.yt.log.filter((l) => l.startsWith("POST /upload"))).toHaveLength(1);
  });

  it("a refusal by the platform fails the entry without retrying", async () => {
    const s = await scheduled();
    const e = await entryAt(s);
    s.at(e.scheduledFor);
    s.yt.state.behavior = { status: 403 };
    tick(s.deps);
    await processNext(s.worker as never);
    expect(s.schedule.get(e.id)).toMatchObject({ status: "failed", attempts: 1 });
    expect(tick(s.deps).queued).toEqual([]);
  });

  it("an approval revoked after scheduling stops the publication", async () => {
    const s = await scheduled();
    const e = await entryAt(s);
    s.review.revoke(s.id, "salah");
    s.at(e.scheduledFor);
    tick(s.deps);
    await processNext(s.worker as never);
    expect(s.schedule.get(e.id)).toMatchObject({ status: "failed" });
    expect(s.schedule.get(e.id)!.lastError).toContain("publikasi ditolak");
    expect(s.yt.videos).toHaveLength(0);
    expect(s.yt.log.some((l) => l.includes("/upload"))).toBe(false);
  });

  it("an unknown upload outcome is never retried by the scheduler", async () => {
    const s = await scheduled();
    const e = await entryAt(s);
    s.at(e.scheduledFor);
    s.yt.state.behavior = { dropResponse: true };
    tick(s.deps);
    await processNext(s.worker as never);
    s.yt.state.behavior = { expire: true };
    s.at(s.schedule.get(e.id)!.runAt);
    tick(s.deps);
    await processNext(s.worker as never);
    expect(s.schedule.get(e.id)!.status).toBe("failed");
    expect(s.publications.get(1)!.status).toBe("unknown");
    s.yt.state.behavior = {};
    s.at(s.now() + 10 * 86_400_000);
    tick(s.deps);
    expect(await processNext(s.worker as never)).toBeUndefined();
    expect(s.yt.videos).toHaveLength(1);
  });
});

describe("restart and downtime", () => {
  it("entries missed while the computer was off are marked, not sent late", async () => {
    const s = await scheduled();
    const { entry } = await addEntry({ renderId: s.id, accountId: "yt-test", at: "2026-12-09 19:00", ...choices }, s.deps);
    s.at(entry.scheduledFor + 3 * 3_600_000); // grace is 120 minutes
    expect(tick(s.deps).missed).toEqual([entry.id]);
    expect(await processNext(s.worker as never)).toBeUndefined();
    expect(s.schedule.get(entry.id)).toMatchObject({ status: "missed" });
    expect(s.yt.videos).toHaveLength(0);
    rescheduleEntry(entry.id, { at: "2026-12-12 10:00" }, s.deps);
    expect(s.schedule.get(entry.id)!.status).toBe("scheduled");
  });

  it("an entry inside the grace period still runs after a restart", async () => {
    const s = await scheduled();
    const { entry } = await addEntry({ renderId: s.id, accountId: "yt-test", at: "2026-12-09 19:00", ...choices }, s.deps);
    s.at(entry.scheduledFor + 60 * 60_000);
    tick(s.deps);
    await processNext(s.worker as never);
    expect(s.schedule.get(entry.id)!.status).toBe("done");
  });

  it("a worker that died mid-publication is picked up again and the video is not duplicated", async () => {
    const s = await scheduled();
    const { entry } = await addEntry({ renderId: s.id, accountId: "yt-test", at: "2026-12-09 19:00", ...choices }, s.deps);
    s.at(entry.scheduledFor);
    tick(s.deps);
    // Simulate the crash: the job is claimed and the entry begun, then the process vanishes after the upload finished.
    const job = s.jobs.claim(1_000)!;
    expect(s.schedule.begin(entry.id)!.attempts).toBe(1);
    s.yt.state.behavior = { dropResponse: true };
    await expect(import("../core/publishing/run").then(async (m) => {
      const { publication } = await m.requestPublication({ renderId: s.id, accountId: "yt-test", ...choices }, s.deps.publishing);
      return m.runPublication(publication.id, s.deps.publishing);
    })).rejects.toThrow();
    expect(s.yt.videos).toHaveLength(1);
    s.yt.state.behavior = {};
    // Lease expires; a new worker claims the same job and resumes.
    await new Promise((r) => setTimeout(r, 1100));
    void job;
    const result = await processNext({ ...s.worker, leaseMs: 60_000 } as never);
    expect(result?.job.id).toBe(job.id);
    expect(s.schedule.get(entry.id)).toMatchObject({ status: "done", attempts: 1 });
    expect(s.yt.videos).toHaveLength(1);
  });

  it("an entry stuck running whose job gave up goes back through the retry rules", async () => {
    const s = await scheduled();
    const { entry } = await addEntry({ renderId: s.id, accountId: "yt-test", at: "2026-12-09 19:00", ...choices }, s.deps);
    s.at(entry.scheduledFor);
    tick(s.deps);
    s.db.prepare("UPDATE jobs SET status = 'failed', last_error = 'lease expired; outcome unknown' WHERE idempotency_key = ?").run(jobKey(entry.id, 1));
    s.schedule.begin(entry.id);
    expect(tick(s.deps).recovered).toEqual([entry.id]);
    expect(s.schedule.get(entry.id)).toMatchObject({ status: "scheduled", attempts: 1 });
    expect(s.schedule.get(entry.id)!.runAt).toBe(entry.scheduledFor + backoffMs(1));
  });

  it("survives a full process restart: the schedule lives in the database", async () => {
    const s = await scheduled();
    const { entry } = await addEntry({ renderId: s.id, accountId: "yt-test", at: "2026-12-10 10:00", ...choices }, s.deps);
    const reopened = createSchedulingRepo(s.db, () => s.now()); // a fresh repository over the same database
    expect(reopened.get(entry.id)).toMatchObject({ status: "scheduled", scheduledFor: entry.scheduledFor });
  });
});

describe("analytics", () => {
  const published = async () => {
    const s = await scheduled();
    const { entry } = await addEntry({ renderId: s.id, accountId: "yt-test", at: "2026-12-09 19:00", ...choices }, s.deps);
    s.at(entry.scheduledFor);
    tick(s.deps);
    await processNext(s.worker as never);
    const d = { analytics: s.analytics, publishing: s.deps.publishing, now: s.now };
    return { ...s, d };
  };

  it("without the read permission it says so and stores nothing", async () => {
    const s = await published();
    const r = await collectAnalytics(s.d);
    expect(r.collected).toEqual([]);
    expect(r.unavailable[0].reason).toContain("--analytics");
    expect(analyticsReport(s.d)[0].latest).toBeUndefined();
  });

  it("with the permission stores only the numbers the platform returned, and never invents missing ones", async () => {
    const s = await published();
    await s.signIn({ analytics: true });
    expect(s.publications.token("yt-test")!.scope).toBeDefined();
    s.yt.state.stats = { viewCount: "10", likeCount: "2" }; // no commentCount
    const r = await collectAnalytics(s.d);
    expect(r.collected).toEqual([1]);
    const [row] = analyticsReport(s.d);
    expect(row.latest!.metrics).toEqual({ viewCount: 10, likeCount: 2 });
    expect(row.latest!.metrics).not.toHaveProperty("commentCount");
  });

  it("does not poll more often than the minimum interval, and keeps history", async () => {
    const s = await published();
    await s.signIn({ analytics: true });
    await collectAnalytics(s.d);
    expect((await collectAnalytics(s.d)).skipped).toEqual([1]);
    s.at(s.now() + 7 * 3_600_000);
    s.yt.state.stats = { viewCount: "25" };
    await collectAnalytics({ ...s.d, now: s.now });
    const [row] = analyticsReport({ ...s.d, now: s.now });
    expect(row.latest!.metrics).toEqual({ viewCount: 25 });
    expect(row.previous!.metrics.viewCount).toBe(10);
  });

  it("an API refusal is reported per publication and does not stop collection", async () => {
    const s = await published();
    await s.signIn({ analytics: true });
    s.yt.state.metricsStatus = 403;
    const r = await collectAnalytics(s.d);
    expect(r.errors[0].error).toContain("403");
    expect(analyticsReport(s.d)[0].latest).toBeUndefined();
  });

  it("only published publications are reported", async () => {
    const s = await scheduled();
    await s.signIn({ analytics: true });
    expect(analyticsReport({ analytics: s.analytics, publishing: s.deps.publishing })).toEqual([]);
  });
});
