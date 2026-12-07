/** Commands behind `npm run studio -- <group> <action>`. */
import { parseArgs } from "node:util";
import { readInboxFile } from "../adapters/research/documents.ts";
import { compareCompetitors } from "../core/research/compare.ts";
import { checkPublicUrl } from "../core/research/url.ts";
import type { openStudio } from "../worker/context.ts";
import { processNext, researchKey } from "../worker/process.ts";

type Studio = Awaited<ReturnType<typeof openStudio>>;

export const HELP = `Perintah:
  research new "<instruksi>" [--keyword k]... [--url u]... [--doc file]... [--competitor nama]... [--days 30] [--now]
  research list
  research show <id>
  competitor add <nama> --url u [--url u2] [--niche n]
  competitor import            (dari config/project.json)
  competitor list [--niche n]
  competitor compare
  competitor remove <nama>
  video add <url> [--competitor nama] [--title t] [--transcript file] [--notes file]
  video list
  video analyze <id> [--now]
  video remove <id>
File untuk --doc, --transcript, --notes harus berada di workspace/inbox/.`;

export const runCommand = async (argv: string[], studio: Studio, print: (line: string) => void = console.log) => {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      keyword: { type: "string", multiple: true },
      url: { type: "string", multiple: true },
      doc: { type: "string", multiple: true },
      competitor: { type: "string", multiple: true },
      days: { type: "string" },
      niche: { type: "string" },
      title: { type: "string" },
      transcript: { type: "string" },
      notes: { type: "string" },
      now: { type: "boolean" },
    },
  });
  const [group, action, arg] = positionals;
  const { repo, jobs, config, paths, worker } = studio;

  const need = (value: string | undefined, what: string): string => {
    if (!value?.trim()) throw new Error(`${what} wajib diisi`);
    return value.trim();
  };
  const needId = (value: string | undefined) => {
    const id = Number(need(value, "id"));
    if (!Number.isInteger(id)) throw new Error(`id tidak valid: ${value}`);
    return id;
  };
  const competitorId = (name: string) => {
    const found = repo.competitors().find((c) => c.name === name);
    if (!found) throw new Error(`kompetitor "${name}" belum ada; tambahkan dengan "competitor add"`);
    return found.id;
  };
  const inbox = async (file: string | undefined) => (file ? (await readInboxFile(file, paths.inbox)).text : undefined);

  const runNow = async (jobId: number) => {
    if (!values.now) return print('Masuk antrean. Jalankan "npm run worker -- --once".');
    const result = await processNext(worker, jobId);
    if (!result) throw new Error("job tidak bisa dijalankan sekarang (sudah dikerjakan atau gagal sebelumnya)");
    if (result.error) throw new Error(result.error);
  };

  switch (`${group} ${action}`) {
    case "research new": {
      const days = values.days === undefined ? config.research.windowDays : Number(values.days);
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("--days harus 1-365");
      const runId = repo.createRun({
        instruction: need(arg, "instruksi riset"),
        keywords: values.keyword ?? [],
        urls: (values.url ?? []).map(checkPublicUrl),
        documents: await Promise.all((values.doc ?? []).map((f) => readInboxFile(f, paths.inbox))),
        competitorIds: (values.competitor ?? []).map(competitorId),
        windowDays: days,
      });
      // One attempt: a blind retry would spend money twice.
      const { job } = jobs.enqueue({ type: "research.run", payload: { runId }, idempotencyKey: researchKey(runId), maxAttempts: 1 });
      print(`Riset #${runId} dibuat. Model ${config.research.model}, batas $${config.research.maxUsdPerRun} per riset (terpakai bulan ini $${repo.monthCost().toFixed(2)}).`);
      await runNow(job.id);
      if (values.now) print(`Laporan: ${paths.reports}/riset-${runId}.md`);
      return;
    }
    case "research list":
      for (const r of repo.runs()) print(`#${r.id} [${r.status}] $${repo.runCost(r.id).toFixed(3)}  ${r.request.instruction}${r.error ? `\n    ${r.error}` : ""}`);
      return;
    case "research show": {
      const run = repo.run(needId(arg));
      if (!run) throw new Error("riset tidak ada");
      print(JSON.stringify({ ...run, request: { ...run.request, documents: run.request.documents.map((d) => d.name) }, sources: repo.sources(run.id).map(({ excerpts, ...s }) => s) }, null, 2));
      return;
    }
    case "competitor add": {
      const urls = (values.url ?? []).map(checkPublicUrl);
      if (urls.length === 0) throw new Error("--url wajib diisi");
      repo.saveCompetitor(need(arg, "nama"), values.niche ?? config.niche, urls);
      return print("Kompetitor disimpan.");
    }
    case "competitor import":
      for (const c of config.competitors) repo.saveCompetitor(c.name, config.niche, c.urls.map(checkPublicUrl));
      return print(`${config.competitors.length} kompetitor diimpor dari config.`);
    case "competitor list":
      for (const c of repo.competitors(values.niche)) print(`${c.name} (${c.niche}): ${c.urls.join(" ")}`);
      return;
    case "competitor compare": {
      const result = compareCompetitors(repo.videos());
      if (result.length === 0) return print("Belum ada video referensi.");
      const list = (t: [string, number][]) => t.map(([k, n]) => `${k} (${n})`).join(", ") || "-";
      for (const c of result) {
        print(`${c.name}: ${c.analysed} dari ${c.videos} video dianalisis\n  hook: ${list(c.hookTypes)}\n  format: ${list(c.formats)}\n  topik: ${list(c.topics)}`);
      }
      return print("Hitungan hanya dari video yang Anda daftarkan; bukan ukuran performa.");
    }
    case "competitor remove":
      return print(repo.removeCompetitor(competitorId(need(arg, "nama"))) ? "Dihapus." : "Tidak ada.");
    case "video add": {
      const name = values.competitor?.[0];
      const id = repo.saveVideo({
        url: checkPublicUrl(need(arg, "url")),
        competitorId: name ? competitorId(name) : undefined,
        title: values.title,
        transcript: await inbox(values.transcript),
        notes: await inbox(values.notes),
      });
      return print(`Video #${id} disimpan.`);
    }
    case "video list":
      for (const v of repo.videos()) {
        const state = v.analysis ? "dianalisis" : v.transcript || v.notes ? "siap dianalisis" : "tidak bisa dianalisis (tanpa transkrip/catatan)";
        print(`#${v.id} [${state}] ${v.competitor ?? "-"}  ${v.url}`);
      }
      return;
    case "video analyze": {
      const videoId = needId(arg);
      const video = repo.videos().find((v) => v.id === videoId);
      if (!video) throw new Error("video tidak ada");
      if (!video.transcript && !video.notes) throw new Error("tambahkan --transcript atau --notes dulu; video tidak diunduh atau ditonton");
      const { job } = jobs.enqueue({ type: "video.analyze", payload: { videoId }, idempotencyKey: `video:${videoId}:${Date.now()}`, maxAttempts: 1 });
      await runNow(job.id);
      if (values.now) print(JSON.stringify(repo.videos().find((v) => v.id === videoId)!.analysis, null, 2));
      return;
    }
    case "video remove":
      return print(repo.removeVideo(needId(arg)) ? "Dihapus." : "Tidak ada.");
    default:
      print(HELP);
      if (group && group !== "help") throw new Error(`perintah tidak dikenal: ${positionals.slice(0, 2).join(" ")}`);
  }
};
