import { describe, expect, it } from "vitest";
import { analysis, webSources } from "../../tests/research-fixtures";
import { compareCompetitors } from "./compare";
import { metricNumbers, unsupportedMetrics } from "./metrics";
import { costUsd } from "./pricing";
import { renderReport } from "./render";
import { checkPublicUrl } from "./url";
import { parseDate, verifyAnalysis, verifyVideoAnalysis } from "./verify";

const sources = webSources.map((s, i) => ({ ...s, ref: `S${i + 1}` }));
const now = new Date("2026-12-07T00:00:00Z");
const verify = (patch: object, list = sources) => verifyAnalysis({ ...analysis, ...patch }, list, { windowDays: 30, now });

describe("checkPublicUrl", () => {
  it("accepts public web addresses", () => {
    expect(checkPublicUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(checkPublicUrl("http://8.8.8.8/")).toBe("http://8.8.8.8/");
  });
  it.each([
    "file:///etc/passwd", "ftp://example.com", "javascript:alert(1)", "https://u:p@example.com", "http://localhost:3000", "http://127.0.0.1", "http://2130706433",
    "http://0x7f.1", "http://10.1.2.3", "http://192.168.1.1", "http://172.20.0.1", "http://169.254.169.254/latest", "http://100.64.0.1", "http://[::1]/",
    "http://[::ffff:127.0.0.1]/", "http://router", "http://db.internal", "http://localhost./", "halo",
  ])("rejects %s", (url) => {
    expect(() => checkPublicUrl(url)).toThrow();
  });
});

describe("metric guard", () => {
  it("finds numbers presented as metrics, in Indonesian and English", () => {
    expect(metricNumbers("Video itu punya 2,5 juta views dan likes mencapai 10K")).toEqual(["2.5m", "10k"]);
    expect(metricNumbers("engagement naik 45% dan 1.200 pengikut")).toEqual(["45%", "1.200"]);
  });
  it("ignores ordinary numbers", () => {
    expect(metricNumbers("Rilis 2026 membahas 5 langkah memakai Node 24")).toEqual([]);
    expect(metricNumbers("Banyak yang suka tutorial 5 menit. Penonton pemula bertambah.")).toEqual([]);
  });
  it("accepts a number only when the source states it", () => {
    expect(unsupportedMetrics("ditonton 2M views", ["ditonton 2 juta kali"])).toEqual([]);
    expect(unsupportedMetrics("3 juta views", ["ditonton 2 juta kali"])).toEqual(["3m"]);
  });
});

describe("verifyAnalysis", () => {
  it("drops claims without a collected source", () => {
    const report = verify({ findings: [{ text: "Karangan", confidence: "tinggi", sourceRefs: ["S99"] }, { text: "Tanpa sumber", confidence: "tinggi", sourceRefs: [] }] });
    expect(report.findings).toEqual([]);
    expect(report.removed.map((r) => r.text)).toEqual(["Karangan", "Tanpa sumber"]);
  });

  it("drops invented metrics everywhere but keeps sourced ones", () => {
    const report = verify({
      title: "Video 9 juta views",
      findings: [
        { text: "Ditonton 2 juta kali (views)", confidence: "sedang", sourceRefs: ["S1"] },
        { text: "Kompetitor punya 500 ribu pengikut", confidence: "tinggi", sourceRefs: ["S1"] },
        { text: "Ditonton 2 juta views", confidence: "tinggi", sourceRefs: ["S2"] },
      ],
      opportunities: [{ idea: "Ide", reason: "bisa dapat 1 juta views", sourceRefs: ["S2"] }],
      limitations: ["rata-rata 77% retensi"],
    });
    expect(report.findings.map((f) => f.text)).toEqual(["Ditonton 2 juta kali (views)"]);
    expect(report.opportunities).toEqual([]);
    expect(report.title).toBe("Laporan riset");
    expect(JSON.stringify(report)).not.toMatch(/500 ribu|9 juta|77%|1 juta/);
  });

  it("lowers confidence for a single website and strips model-written links", () => {
    const report = verify({ findings: [{ text: "Lihat https://jahat.example/x", confidence: "tinggi", sourceRefs: ["S1"] }] });
    expect(report.findings[0]).toMatchObject({ confidence: "rendah", text: "Lihat [tautan dihapus]" });
  });

  it("marks a trend supported only with two sites dated inside the window", () => {
    expect(verify({}).trends[0]).toMatchObject({ strength: "didukung", evidence: { domains: 2, datedInWindow: 2, undated: 0 } });
    const old = [sources[0], { ...sources[1], publishedAt: null }];
    expect(verify({}, old).trends[0]).toMatchObject({ strength: "lemah", evidence: { datedInWindow: 1, undated: 1 } });
  });

  it("always states that there is no platform performance data", () => {
    const report = verify({}, [sources[0], { ...sources[1], publishedAt: null }]);
    expect(report.limitations.join(" ")).toMatch(/Tidak ada data views/);
    expect(report.limitations.join(" ")).toMatch(/1 dari 2 sumber tidak punya tanggal/);
  });

  it("parses absolute and relative dates, never guessing", () => {
    expect(parseDate("3 days ago", now)?.toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(parseDate("April 30, 2025", now)?.getFullYear()).toBe(2025);
    expect(parseDate("baru-baru ini", now)).toBeNull();
    expect(parseDate(null, now)).toBeNull();
  });

  it("keeps visual notes only when the user wrote notes", () => {
    const video = { hook: "50 juta views!", hookType: "klaim" as const, format: "animasi" as const, topics: [], visualApproach: "neon", takeaways: [] };
    expect(verifyVideoAnalysis(video, ["transkrip"], false)).toMatchObject({ hook: "", visualApproach: "" });
  });
});

describe("renderReport", () => {
  it("lists sources with dates and escapes outside text", () => {
    const hostile = [{ ...sources[0], title: "[klik](http://jahat) <script>", publishedAt: null }];
    const markdown = renderReport(verify({}), hostile, { instruction: "x\n# judul palsu", createdAt: "2026-12-07T00:00:00Z", costUsd: 0.1 });
    expect(markdown).toContain("terbit: tidak tersedia; diambil: 2026-12-07");
    expect(markdown).toContain("\\[klik\\]");
    expect(markdown).not.toContain("<script>");
    expect(markdown).not.toContain("\n# judul palsu");
    expect(markdown).toContain("## Keterbatasan");
  });
});

describe("compare and cost", () => {
  it("counts only analysed videos", () => {
    const analysed = { hook: "", hookType: "pertanyaan" as const, format: "animasi" as const, topics: ["Docker", "docker"], visualApproach: "", takeaways: [] };
    const [row] = compareCompetitors([{ competitor: "K", url: "u1", analysis: analysed }, { competitor: "K", url: "u2", analysis: null }]);
    expect(row).toMatchObject({ videos: 2, analysed: 1, hookTypes: [["pertanyaan", 1]], topics: [["docker", 2]] });
  });
  it("prices tokens and searches", () => {
    expect(costUsd({ model: "claude-opus-5-5", inputTokens: 1e6, outputTokens: 1e6, cacheWriteTokens: 0, cacheReadTokens: 0, searches: 1000 })).toBeCloseTo(34);
    expect(costUsd({ model: "unknown", inputTokens: 1e6, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, searches: 0 })).toBeCloseTo(4);
  });
});
