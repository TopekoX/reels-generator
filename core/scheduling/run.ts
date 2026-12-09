/**
 * Scheduling: the calendar, due-entry handling, bounded retries and recovery. It runs inside plain Node (see worker/scheduler.ts);
 * nothing here needs Claude Code. Publishing itself is delegated to core/publishing, which is idempotent.
 */
import { NetworkError } from "../../adapters/http.ts";
import { RetryableError } from "../../adapters/publish/types.ts";
import type { createJobs } from "../../db/jobs.ts";
import type { Entry, EntryChoices, SchedulingRepo } from "../../db/scheduling.ts";
import { requirePublishable } from "../review/gate.ts";
import { parseChoices } from "../publishing/metadata.ts";
import { requestPublication, runPublication, type PublishingDeps } from "../publishing/run.ts";
import { addDays, formatLocal, localDate, nextSlots, slotsBetween, zonedToUtc, dayOf } from "./time.ts";

export type SchedulingDeps = {
  schedule: SchedulingRepo;
  jobs: ReturnType<typeof createJobs>;
  publishing: PublishingDeps;
  now?: () => number;
};

const nowOf = (d: SchedulingDeps) => (d.now ?? Date.now)();
const tzOf = (d: SchedulingDeps) => d.publishing.config.schedule.timezone;

export const backoffMs = (attempts: number): number => Math.min(2 * 3_600_000, 5 * 60_000 * 2 ** Math.max(0, attempts - 1));
export const jobKey = (entryId: number, attempt: number) => `schedule:${entryId}:${attempt}`;

export type AddInput = { renderId: number; accountId: string; at?: string; nextSlot?: boolean } & EntryChoices;

/** Adds one calendar entry. Everything that can be known now is checked now: approval, choices, account, time. */
export const addEntry = async (input: AddInput, deps: SchedulingDeps): Promise<{ entry: Entry; notes: string[] }> => {
  const { publishing, schedule } = deps;
  const tz = tzOf(deps);
  if (!publishing.config.accounts.some((a) => a.id === input.accountId)) throw new Error(`akun "${input.accountId}" tidak ada di config.accounts`);
  if (publishing.publications.forRender(input.renderId, input.accountId)) throw new Error(`render #${input.renderId} sudah punya publikasi untuk akun ${input.accountId}; tidak dijadwalkan lagi`);
  const publishable = await requirePublishable(input.renderId, publishing.review);
  parseChoices(input, { aiGenerated: publishable.disclosures.aiGenerated, accountHasPublished: publishing.publications.hasPublished(input.accountId) });

  const notes: string[] = [];
  const taken = schedule.takenBy(input.accountId);
  let at: number;
  if (input.at && input.nextSlot) throw new Error("pilih salah satu: --at atau --next-slot");
  if (input.at) {
    const zoned = zonedToUtc(input.at, tz);
    at = zoned.ms;
    if (zoned.ambiguous) notes.push(`jam ${input.at} terjadi dua kali di ${tz} (jam diundur); dipakai kemunculan pertama`);
    if (at <= nowOf(deps)) throw new Error(`waktu ${input.at} (${tz}) sudah lewat`);
    if (taken.has(at)) throw new Error(`akun ${input.accountId} sudah punya jadwal pada ${input.at}`);
  } else if (input.nextSlot) {
    const slots = publishing.config.schedule.slots;
    if (!slots.length) throw new Error("config.schedule.slots kosong; isi slot atau pakai --at");
    const [first] = nextSlots(slots, tz, nowOf(deps), 1, taken);
    if (first === undefined) throw new Error("tidak ada slot kosong dalam 60 hari ke depan");
    at = first;
  } else throw new Error("tentukan waktu: --at \"YYYY-MM-DD HH:MM\" atau --next-slot");

  const { privacy, madeForKids, confirmPublic } = input;
  return { entry: schedule.add({ renderId: input.renderId, accountId: input.accountId, at, timezone: tz, choices: { privacy, madeForKids, confirmPublic } }), notes };
};

export const rescheduleEntry = (id: number, input: { at?: string; nextSlot?: boolean }, deps: SchedulingDeps): Entry => {
  const entry = deps.schedule.get(id);
  if (!entry) throw new Error(`jadwal #${id} tidak ada`);
  const tz = tzOf(deps);
  let at: number | undefined;
  if (input.at) at = zonedToUtc(input.at, tz).ms;
  else if (input.nextSlot) at = nextSlots(deps.publishing.config.schedule.slots, tz, nowOf(deps), 1, deps.schedule.takenBy(entry.accountId))[0];
  if (at === undefined) throw new Error("tentukan --at atau --next-slot (dengan slot di config)");
  if (at <= nowOf(deps)) throw new Error("waktu sudah lewat");
  deps.schedule.reschedule(id, at);
  return deps.schedule.get(id)!;
};

/**
 * One pass: marks entries missed, recovers entries stranded by a crash, and queues jobs for due ones.
 * Safe to run any number of times; a job key per (entry, attempt) prevents duplicate jobs.
 */
export const tick = (deps: SchedulingDeps): { missed: number[]; queued: number[]; recovered: number[] } => {
  const { schedule, jobs, publishing } = deps;
  const at = nowOf(deps);
  const cfg = publishing.config.schedule;
  const missed = schedule.markMissed(cfg.graceMinutes * 60_000, at).map((e) => e.id);

  // A running entry whose job gave up (the process died too many times) goes back through the retry rules.
  const recovered: number[] = [];
  for (const e of schedule.list(["running"])) {
    const job = jobs.getByKey(jobKey(e.id, e.attempts));
    if (job?.status !== "failed") continue;
    recovered.push(e.id);
    if (e.attempts >= cfg.maxAttempts) schedule.fail(e.id, `pekerjaan berhenti tanpa hasil setelah ${e.attempts} percobaan: ${job.lastError ?? ""}`);
    else schedule.retry(e.id, `pekerjaan terputus: ${job.lastError ?? "tidak diketahui"}`, at + backoffMs(e.attempts));
  }

  const queued: number[] = [];
  for (const e of schedule.due(at)) {
    // Two job attempts at most: the second only exists to pick up a crashed worker's lease; publishing resumes safely.
    const { created } = jobs.enqueue({ type: "schedule.run", payload: { entryId: e.id }, idempotencyKey: jobKey(e.id, e.attempts + 1), maxAttempts: 2 });
    if (created) queued.push(e.id);
  }
  return { missed, queued, recovered };
};

const isTemporary = (error: unknown) => error instanceof RetryableError || error instanceof NetworkError;

/** The job handler. Domain failures are recorded on the entry and do not throw, so the queue never retries them blindly. */
export const executeEntry = async (entryId: number, deps: SchedulingDeps): Promise<{ status: Entry["status"] | "skipped" }> => {
  const { schedule, publishing } = deps;
  const entry = schedule.begin(entryId);
  if (!entry) return { status: "skipped" };
  try {
    const { publication } = await requestPublication({ renderId: entry.renderId, accountId: entry.accountId, ...entry.choices }, publishing);
    await runPublication(publication.id, publishing);
    schedule.done(entryId, publication.id);
    return { status: "done" };
  } catch (error) {
    const max = publishing.config.schedule.maxAttempts;
    if (isTemporary(error) && entry.attempts < max) {
      schedule.retry(entryId, error, nowOf(deps) + backoffMs(entry.attempts));
      return { status: "scheduled" };
    }
    // Permanent refusal, an unknown outcome, a refused approval, or attempts used up: a person decides next.
    const suffix = isTemporary(error) ? ` (batas ${max} percobaan tercapai)` : "";
    schedule.fail(entryId, `${(error as Error).message}${suffix}`);
    return { status: "failed" };
  }
};

export type CalendarItem = { kind: "entry"; time: string; entry: Entry } | { kind: "slot"; time: string; free: boolean };
export type CalendarDay = { date: string; weekday: string; items: CalendarItem[] };

/** The next `days` days in the project timezone: entries and the configured slots still free. */
export const calendar = (days: number, accountId: string | undefined, deps: SchedulingDeps): CalendarDay[] => {
  const tz = tzOf(deps);
  const from = nowOf(deps);
  const to = from + days * 86_400_000;
  const entries = deps.schedule.list().filter((e) => e.status !== "cancelled" && e.scheduledFor > from - 86_400_000 && e.scheduledFor <= to && (!accountId || e.accountId === accountId));
  const slots = slotsBetween(deps.publishing.config.schedule.slots, tz, from, to);
  const byDate = new Map<string, CalendarItem[]>();
  const push = (ms: number, item: CalendarItem) => {
    const date = localDate(ms, tz);
    byDate.set(date, [...(byDate.get(date) ?? []), item]);
  };
  const usedSlots = new Set(entries.map((e) => e.scheduledFor));
  for (const e of entries) push(e.scheduledFor, { kind: "entry", time: formatLocal(e.scheduledFor, tz).slice(11), entry: e });
  for (const ms of slots) if (!usedSlots.has(ms)) push(ms, { kind: "slot", time: formatLocal(ms, tz).slice(11), free: true });
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, items]) => ({ date, weekday: dayOf(date), items: items.sort((a, b) => a.time.localeCompare(b.time)) }));
};

export { addDays };
