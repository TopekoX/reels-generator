/** JSON-lines logger that redacts credentials. */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const SECRET_KEY = /api[-_]?key|token|secret|passw|authorization|cookie|credential/i;
const SECRET_ENV = /KEY|TOKEN|SECRET|PASSWORD/;
const MASK = "[redacted]";

export const redact = (value: unknown, env: NodeJS.ProcessEnv = process.env): unknown => {
  const known = Object.entries(env)
    .filter(([name, v]) => SECRET_ENV.test(name) && v && v.length >= 6)
    .map(([, v]) => v as string);
  const scrub = (s: string) =>
    known
      .reduce((acc, secret) => acc.split(secret).join(MASK), s)
      .replace(/\b(Bearer)\s+[\w.~+/=-]+/gi, `$1 ${MASK}`)
      .replace(/([?&](?:key|api_key|access_token|token|client_secret|upload_id)=)[^&\s"']+/gi, `$1${MASK}`);

  const seen = new Set<object>();
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return scrub(v);
    if (typeof v !== "object" || v === null) return v;
    if (seen.has(v)) return "[circular]";
    seen.add(v);
    let result: unknown;
    if (v instanceof Error) result = { name: v.name, message: scrub(v.message), stack: v.stack && scrub(v.stack) };
    else if (Array.isArray(v)) result = v.map(walk);
    else result = Object.fromEntries(Object.entries(v).map(([k, item]) => [k, SECRET_KEY.test(k) ? MASK : walk(item)]));
    seen.delete(v);
    return result;
  };
  return walk(value);
};

type Level = "info" | "warn" | "error";

/** Writes to stderr and, when `dir` is given, to a daily file in it. */
export const createLogger = ({ dir, write = (line: string) => process.stderr.write(line) }: { dir?: string; write?: (line: string) => void } = {}) => {
  const log = (level: Level) => (event: string, data: Record<string, unknown> = {}) => {
    const time = new Date().toISOString();
    const line = `${JSON.stringify({ time, level, event: redact(event), data: redact(data) })}\n`;
    write(line);
    if (dir) {
      mkdirSync(dir, { recursive: true });
      appendFileSync(path.join(dir, `studio-${time.slice(0, 10)}.log`), line);
    }
  };
  return { info: log("info"), warn: log("warn"), error: log("error") };
};
