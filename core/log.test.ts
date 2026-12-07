import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "../tests/helpers";
import { createLogger, redact } from "./log";

const env = { ELEVENLABS_API_KEY: "sk-super-secret", HOME: "/home/x" };

describe("redact", () => {
  it("masks secret keys, known env values, bearer tokens and URL keys", () => {
    const error = new Error("401 for sk-super-secret");
    const out = JSON.stringify(
      redact(
        { apiKey: "a1", nested: [{ Authorization: "b2" }], note: "Bearer abc.def", url: "https://x.test/?key=c3&q=1", error },
        env,
      ),
    );
    for (const secret of ["a1", "b2", "abc.def", "c3", "sk-super-secret"]) expect(out).not.toContain(secret);
    expect(out).toContain("q=1");
  });

  it("leaves ordinary values alone and survives cycles", () => {
    const value: Record<string, unknown> = { home: "/home/x", n: 1 };
    value.self = value;
    expect(redact(value, env)).toEqual({ home: "/home/x", n: 1, self: "[circular]" });
  });
});

describe("createLogger", () => {
  it("writes redacted JSON lines to a daily file", async () => {
    const dir = await tempDir();
    createLogger({ dir, write: () => {} }).info("started", { token: "t0p" });
    const [file] = await readdir(dir);
    const line = JSON.parse(await readFile(path.join(dir, file), "utf8"));
    expect(line).toMatchObject({ level: "info", event: "started", data: { token: "[redacted]" } });
  });
});
