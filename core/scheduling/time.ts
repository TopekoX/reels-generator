/** Project-timezone arithmetic with IANA zones and DST. Stored times are UTC; the zone is for input and display. */

const parts = (ms: number, tz: string) => {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const get = Object.fromEntries(f.formatToParts(new Date(ms)).map((p) => [p.type, Number(p.value)]));
  return { y: get.year, mo: get.month, d: get.day, h: get.hour, mi: get.minute, s: get.second };
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Local wall-clock minus UTC, in ms, at this instant. */
export const offsetMs = (ms: number, tz: string): number => {
  const p = parts(ms, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
};

/** "YYYY-MM-DD HH:MM" as seen in `tz`. */
export const formatLocal = (ms: number, tz: string): string => {
  const p = parts(ms, tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)} ${pad(p.h)}:${pad(p.mi)}`;
};

/**
 * Wall-clock time in `tz` to a UTC instant. A time that does not exist (clocks jump forward) is an error;
 * a time that happens twice (clocks go back) resolves to the first one and says so.
 */
export const zonedToUtc = (local: string, tz: string): { ms: number; ambiguous: boolean } => {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) throw new Error(`waktu "${local}" tidak valid; pakai "YYYY-MM-DD HH:MM" dalam zona ${tz}`);
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const wanted = `${y}-${pad(mo)}-${pad(d)} ${pad(h)}:${pad(mi)}`;
  if (formatLocal(guess, "UTC") !== wanted) throw new Error(`waktu "${local}" bukan tanggal yang valid`);
  const day = 86_400_000;
  const valid = [...new Set([guess - offsetMs(guess - day, tz), guess - offsetMs(guess + day, tz)])].filter((ms) => formatLocal(ms, tz) === wanted).sort((a, b) => a - b);
  if (!valid.length) throw new Error(`waktu "${local}" tidak ada di ${tz} (jam dimajukan karena perubahan DST); pilih waktu lain`);
  return { ms: valid[0], ambiguous: valid.length > 1 };
};

export const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Day = (typeof DAYS)[number];
export type Slot = { day: Day; time: string };

const addDays = (date: string, n: number): string => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const dayOf = (date: string): Day => {
  const [y, m, d] = date.split("-").map(Number);
  return DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};

/** Slot instants after `fromMs`, in order. Slots that fall in a DST gap are skipped. */
export const slotsBetween = (slots: Slot[], tz: string, fromMs: number, toMs: number): number[] => {
  const out: number[] = [];
  const first = formatLocal(fromMs, tz).slice(0, 10);
  for (let i = 0; i <= Math.ceil((toMs - fromMs) / 86_400_000) + 1; i++) {
    const date = addDays(first, i);
    for (const slot of slots) {
      if (slot.day !== dayOf(date)) continue;
      try {
        const { ms } = zonedToUtc(`${date} ${slot.time}`, tz);
        if (ms > fromMs && ms <= toMs) out.push(ms);
      } catch {
        /* nonexistent local time */
      }
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
};

/** The first `count` free slots after `fromMs` (within 60 days). */
export const nextSlots = (slots: Slot[], tz: string, fromMs: number, count: number, taken: ReadonlySet<number> = new Set()): number[] =>
  slotsBetween(slots, tz, fromMs, fromMs + 60 * 86_400_000).filter((ms) => !taken.has(ms)).slice(0, count);

export const localDate = (ms: number, tz: string) => formatLocal(ms, tz).slice(0, 10);
export { addDays, dayOf };
