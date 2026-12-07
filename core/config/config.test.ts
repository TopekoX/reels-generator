import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "../../tests/helpers";
// @ts-expect-error plain ESM script without type declarations
import { PROVIDERS } from "../../scripts/voice/providers.mjs";
import example from "../../config/project.example.json";
import { loadProjectConfig } from "./load";
import * as renderer from "../../src/lib/content";
import { projectSchema, STYLE_IDS, VIDEO } from "./schema";

const issues = (patch: object) => {
  const result = projectSchema.safeParse({ ...example, ...patch });
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("project schema", () => {
  it("matches the renderer's styles and video format", () => {
    expect(STYLE_IDS).toEqual(renderer.STYLE_IDS);
    expect(VIDEO).toEqual(renderer.VIDEO);
  });

  it("accepts the example", () => {
    expect(issues({})).toEqual([]);
  });

  it("offers exactly the providers the TTS module has, plus none", () => {
    for (const provider of ["none", ...Object.keys(PROVIDERS)]) {
      expect(issues({ voice: { provider, voice: "x" } })).toEqual([]);
    }
    expect(issues({ voice: { provider: "piper" } })).not.toEqual([]);
  });

  it("applies the TTS module's own voice rules", () => {
    expect(issues({ voice: { provider: "elevenlabs" } })[0]).toContain("butuh voice.voice");
    expect(issues({ voice: { provider: "edge", rate: 2 } })[0]).toContain("0.7");
  });

  it.each([
    ["unknown key (e.g. a pasted secret)", { apiKey: "x" }],
    ["unknown style", { styleId: "nope" }],
    ["unsupported format", { format: { width: 720, height: 1280, fps: 30 } }],
    ["bad duration order", { durationSeconds: { min: 30, target: 20, max: 60 } }],
    ["bad time zone", { schedule: { timezone: "Mars/Base" } }],
    ["bad slot time", { schedule: { timezone: "UTC", slots: [{ day: "mon", time: "25:00" }] } }],
    ["non-web URL", { researchSources: ["file:///etc/passwd"] }],
    ["URL with credentials", { researchSources: ["https://a:b@example.com"] }],
    ["not a URL", { researchSources: ["halo"] }],
    ["duplicate account", { accounts: [1, 2].map(() => ({ id: "a", platform: "youtube", handle: "h" })) }],
  ])("rejects %s", (_, patch) => {
    expect(issues(patch)).not.toEqual([]);
  });
});

describe("loadProjectConfig", () => {
  it("names the file and field", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "project.json");
    await expect(loadProjectConfig(file)).rejects.toThrow('run "npm run setup"');
    await writeFile(file, "{");
    await expect(loadProjectConfig(file)).rejects.toThrow("not valid JSON");
    await writeFile(file, JSON.stringify({ ...example, niche: " " }));
    await expect(loadProjectConfig(file)).rejects.toThrow("- niche:");
  });
});
