import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "../tests/helpers";
import { migrate, openDatabase } from "./client";
import { createJobs } from "./jobs";

const queue = () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const clock = { now: 1000 };
  return { clock, jobs: createJobs(db, () => clock.now) };
};
const work = { type: "render", payload: { id: 1 }, idempotencyKey: "render:1" };

describe("migrate", () => {
  it("applies once and rolls back a broken migration completely", async () => {
    const dir = await tempDir();
    await writeFile(path.join(dir, "001_a.sql"), "CREATE TABLE a (x);");
    const db = openDatabase(path.join(dir, "t.sqlite"));
    expect(migrate(db, dir)).toEqual(["001_a.sql"]);
    expect(migrate(db, dir)).toEqual([]);
    await writeFile(path.join(dir, "002_b.sql"), "CREATE TABLE b (x); THIS IS NOT SQL;");
    expect(() => migrate(db, dir)).toThrow();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'b'").get()).toBeUndefined();
    db.close();
  });
});

describe("jobs", () => {
  it("does not duplicate work for the same key", () => {
    const { jobs } = queue();
    const first = jobs.enqueue(work);
    expect(jobs.enqueue(work)).toMatchObject({ created: false, job: { id: first.job.id } });
    expect(() => jobs.enqueue({ ...work, payload: { id: 2 } })).toThrow("different work");
  });

  it("gives a due job to one claimer only", () => {
    const { jobs, clock } = queue();
    jobs.enqueue({ ...work, runAt: 5000 });
    expect(jobs.claim(100)).toBeUndefined();
    clock.now = 5000;
    expect(jobs.claim(100)).toMatchObject({ status: "running", attempts: 1, payload: { id: 1 } });
    expect(jobs.claim(100)).toBeUndefined();
  });

  it("retries with a delay, then fails, storing a redacted error", () => {
    const { jobs, clock } = queue();
    const { job } = jobs.enqueue({ ...work, maxAttempts: 2 });
    jobs.fail(jobs.claim(100)!, new Error("boom"), 500);
    expect(jobs.claim(100)).toBeUndefined();
    clock.now += 500;
    jobs.fail(jobs.claim(100)!, new Error("Bearer abc123"));
    expect(jobs.get(job.id)).toMatchObject({ status: "failed", attempts: 2, lastError: "Bearer [redacted]" });
  });

  it("recovers an expired lease and ignores the stale worker", () => {
    const { jobs, clock } = queue();
    jobs.enqueue(work);
    const stale = jobs.claim(100)!;
    clock.now += 101;
    const fresh = jobs.claim(100)!;
    expect(fresh.attempts).toBe(2);
    expect(jobs.complete(stale)).toBe(false);
    expect(jobs.complete(fresh)).toBe(true);
  });

  it("never repeats a single-attempt job whose worker died", () => {
    const { jobs, clock } = queue();
    const { job } = jobs.enqueue({ ...work, maxAttempts: 1 });
    jobs.claim(100);
    clock.now += 101;
    expect(jobs.claim(100)).toBeUndefined();
    expect(jobs.get(job.id)).toMatchObject({ status: "failed", lastError: "lease expired; outcome unknown" });
  });

  it("keeps a renewed lease", () => {
    const { jobs, clock } = queue();
    jobs.enqueue(work);
    const job = jobs.claim(100)!;
    clock.now += 90;
    expect(jobs.renew(job, 100)).toBe(true);
    clock.now += 90;
    expect(jobs.claim(100)).toBeUndefined();
  });

  it("survives a restart", async () => {
    const file = path.join(await tempDir(), "q.sqlite");
    const first = openDatabase(file);
    migrate(first);
    createJobs(first).enqueue(work);
    first.close();
    const second = openDatabase(file);
    expect(createJobs(second).claim(100)).toMatchObject({ type: "render" });
    second.close();
  });
});
