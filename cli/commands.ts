/** Commands behind `npm run studio -- <group> <action>`. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { readInboxFile } from "../adapters/research/documents.ts";
import { renderBrief, renderIdea, renderScript } from "../core/planning/render.ts";
import { approveRender, rejectRender, requestRevision, revokeApproval } from "../core/review/approval.ts";
import { requirePublishable } from "../core/review/gate.ts";
import { loginAccount, logoutAccount, requestPublication, runPublication } from "../core/publishing/run.ts";
import { addEntry, calendar, rescheduleEntry, tick } from "../core/scheduling/run.ts";
import { formatLocal } from "../core/scheduling/time.ts";
import { analyticsReport, collectAnalytics } from "../core/analytics/collect.ts";
import { generateKey } from "../core/crypto.ts";
import { runQc } from "../core/review/qc.ts";
import { isBusy } from "../db/renders.ts";
import { prepareRender } from "../core/production/pipeline.ts";
import { saveEditedScript } from "../core/planning/run.ts";
import { scriptDraftSchema } from "../core/planning/schema.ts";
import { toDraft } from "../core/planning/storyboard.ts";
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
  idea generate [--research id] [--focus teks] [--count n] [--now]
  idea add "<judul>" --angle a --pillar p --hook h --rationale r
  idea list [--status proposed|approved|rejected|queued]
  idea show <id>
  idea edit <id> [--title t] [--angle a] [--pillar p] [--hook h] [--rationale r]   (membatalkan persetujuan)
  idea approve <id> [--note n]
  idea reject <id> [--note n]
  idea queue <id>              (antrean produksi; hanya ide yang disetujui)
  idea queued
  brief new <idIde> [--now]    (ide harus disetujui)
  brief show <idIde>
  script new <idIde> [--feedback teks] [--now]
  script list <idIde>
  script show <idNaskah>
  script draft <idNaskah>      (JSON yang bisa diedit)
  script edit <idIde> --file naskah.json   (.json, di workspace/inbox/)     (menjadi versi baru, berstatus draft)
  script approve <idNaskah> [--note n]
  script reject <idNaskah> [--note n]
  render new <idIde> [--force] [--confirm-paid] [--now]   (butuh ide dan naskah yang disetujui)
  render list [idIde]
  render show <idRender>
  review run <idRender>        (preview + pemeriksaan kualitas + lembar review)
  review show <idRender>
  review approve <idRender> --ai-disclosure yes|no --manual-checked [--accept-warnings] [--note n]
  review revise <idRender> --note "yang harus diperbaiki"
  review reject <idRender> [--note n]
  review revoke <idRender> [--note n]
  review publishable <idRender>   (apakah boleh dipublikasikan; publish memakai pemeriksaan yang sama)
  publish keygen                  (kunci enkripsi token untuk .env)
  publish capabilities
  publish login <idAkun> [--analytics]   (--analytics meminta izin baca tambahan untuk metrik)
  publish logout <idAkun>
  publish run <idRender> --account <idAkun> --privacy private|unlisted|public --made-for-kids yes|no [--confirm-public]
  publish resume <idPublikasi>    (lanjutkan/periksa unggahan yang terputus)
  publish retry <idPublikasi>     (unggah ulang setelah ditolak platform)
  publish resolve <idPublikasi> --video-id ID --video-url URL | --not-published
  publish list | show <idPublikasi>
  schedule add <idRender> --account <id> (--at "YYYY-MM-DD HH:MM" | --next-slot) --privacy ... --made-for-kids yes|no [--confirm-public]
  schedule calendar [--days 14] [--account <id>] | list | tick
  schedule cancel <idJadwal> | reschedule <idJadwal> (--at "..." | --next-slot)
  analytics collect | analytics report   (penjadwal: npm run scheduler)
File untuk --doc, --transcript, --notes harus berada di workspace/inbox/.`;

const failWith = (message: string): never => {
  throw new Error(message);
};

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
      research: { type: "string" },
      focus: { type: "string" },
      count: { type: "string" },
      angle: { type: "string" },
      pillar: { type: "string" },
      hook: { type: "string" },
      rationale: { type: "string" },
      status: { type: "string" },
      note: { type: "string" },
      feedback: { type: "string" },
      file: { type: "string" },
      force: { type: "boolean" },
      "confirm-paid": { type: "boolean" },
      "ai-disclosure": { type: "string" },
      "manual-checked": { type: "boolean" },
      "accept-warnings": { type: "boolean" },
      account: { type: "string" },
      privacy: { type: "string" },
      "made-for-kids": { type: "string" },
      "confirm-public": { type: "boolean" },
      "video-id": { type: "string" },
      "video-url": { type: "string" },
      "not-published": { type: "boolean" },
      at: { type: "string" },
      "next-slot": { type: "boolean" },
      analytics: { type: "boolean" },
    },
  });
  const [group, action, arg] = positionals;
  const { repo, plan, renders, jobs, config, paths, worker } = studio;
  const reviewDeps = () => studio.reviewDeps();

  const printPublication = (p: import("../db/publishing.ts").Publication) => {
    print(`Publikasi #${p.id} render #${p.renderId} ${p.platform}/${p.accountId}: ${p.status}`);
    if (p.platformUrl) print(`  ${p.platformUrl} (ID ${p.platformVideoId}, privasi tercatat: ${p.privacyActual ?? "?"})`);
    if (p.error) print(`  ${p.error}`);
    for (const n of p.notes) print(`  catatan: ${n}`);
    if (p.status === "unknown") print(`  Periksa channel Anda. Putuskan dengan "publish resolve ${p.id} --video-id ... --video-url ..." atau "--not-published".`);
  };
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

  const runNow = async (jobId: number): Promise<unknown> => {
    if (!values.now) return void print('Masuk antrean. Jalankan "npm run worker -- --once".');
    const result = await processNext(worker, jobId);
    if (!result) throw new Error("job tidak bisa dijalankan sekarang (sudah dikerjakan atau gagal sebelumnya)");
    if (result.error) throw new Error(result.error);
    return result.result;
  };
  /** Planning jobs are paid and must not repeat blindly: one attempt, a fresh key per request. */
  const enqueuePlanning = (type: string, payload: object) =>
    jobs.enqueue({ type, payload, idempotencyKey: `${type}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`, maxAttempts: 1 }).job.id;
  const pillar = (value: string) => {
    const found = config.contentPillars.find((p) => p.toLowerCase() === value.trim().toLowerCase());
    if (!found) throw new Error(`pilar "${value}" tidak ada; pilihan: ${config.contentPillars.join(", ")}`);
    return found;
  };
  const showIdeas = (ids: number[]) => ids.forEach((id) => print(renderIdea(plan.idea(id)!)));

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
    case "idea generate": {
      const researchRunId = values.research === undefined ? undefined : needId(values.research);
      const count = values.count === undefined ? undefined : Number(values.count);
      if (count !== undefined && (!Number.isInteger(count) || count < 1)) throw new Error("--count harus bilangan bulat positif");
      const jobId = enqueuePlanning("ideas.generate", { researchRunId, focus: values.focus, count });
      const result = (await runNow(jobId)) as { created: number[]; skipped: { title: string; reason: string }[] } | undefined;
      if (!result) return;
      print(`${result.created.length} ide dibuat (status proposed; belum ada yang disetujui).`);
      showIdeas(result.created);
      for (const s of result.skipped) print(`Dilewati: ${s.title}: ${s.reason}`);
      return;
    }
    case "idea add": {
      const id = plan.createIdea({
        title: need(arg, "judul"),
        angle: need(values.angle, "--angle"),
        pillar: pillar(need(values.pillar, "--pillar")),
        hook: need(values.hook, "--hook"),
        rationale: values.rationale?.trim() || "Diusulkan manual.",
        sourceRefs: [],
        origin: "manual",
      });
      return print(`Ide #${id} disimpan (proposed).`);
    }
    case "idea list": {
      const status = values.status as "proposed" | "approved" | "rejected" | "queued" | undefined;
      if (status && !["proposed", "approved", "rejected", "queued"].includes(status)) throw new Error("--status tidak dikenal");
      for (const i of plan.ideas(status)) print(`#${i.id} [${i.status}] ${i.pillar}: ${i.title}`);
      return;
    }
    case "idea show":
      return print(renderIdea(plan.idea(needId(arg)) ?? failWith("ide tidak ada")));
    case "idea edit": {
      const id = needId(arg);
      const edited = plan.editIdea(id, {
        title: values.title,
        angle: values.angle,
        pillar: values.pillar === undefined ? undefined : pillar(values.pillar),
        hook: values.hook,
        rationale: values.rationale,
      });
      return print(`Ide diubah; persetujuan sebelumnya dibatalkan (status ${edited.status}).`);
    }
    case "idea approve":
      plan.approveIdea(needId(arg), values.note);
      return print("Ide disetujui.");
    case "idea reject":
      plan.rejectIdea(needId(arg), values.note);
      return print("Ide ditolak.");
    case "idea queue":
      plan.queueIdea(needId(arg));
      return print("Ide masuk antrean produksi. Produksi belum berjalan otomatis (Fase 4).");
    case "idea queued":
      for (const i of plan.queue()) print(`#${i.id} ${i.title}`);
      return;
    case "brief new": {
      const id = needId(arg);
      if (!plan.idea(id)) throw new Error("ide tidak ada");
      const result = await runNow(enqueuePlanning("brief.generate", { ideaId: id }));
      if (result) print(renderBrief(plan.brief(id)!.brief, true));
      return;
    }
    case "brief show": {
      const found = plan.brief(needId(arg));
      if (!found) throw new Error("belum ada brief untuk ide ini");
      return print(renderBrief(found.brief, found.current));
    }
    case "script new": {
      const id = needId(arg);
      if (!plan.idea(id)) throw new Error("ide tidak ada");
      const scriptId = await runNow(enqueuePlanning("script.generate", { ideaId: id, feedback: values.feedback }));
      if (scriptId !== undefined) print(renderScript(plan.script(scriptId as number)!));
      return;
    }
    case "script list":
      for (const s of plan.scripts(needId(arg))) print(`#${s.id} v${s.version} [${s.status}] ${s.origin}, perkiraan ${s.script.estimatedSeconds} detik, hook: ${s.script.hook.text}`);
      return;
    case "script show":
      return print(renderScript(plan.script(needId(arg)) ?? failWith("naskah tidak ada")));
    case "script draft":
      return print(JSON.stringify(toDraft((plan.script(needId(arg)) ?? failWith("naskah tidak ada")).script), null, 2));
    case "script edit": {
      const id = needId(arg);
      const { text } = await readInboxFile(need(values.file, "--file"), paths.inbox, ["json"]);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error("file naskah bukan JSON yang valid");
      }
      const scriptId = saveEditedScript(id, json, { plan, research: repo, config });
      print(`Naskah #${scriptId} disimpan sebagai draft baru; perlu disetujui.`);
      return;
    }
    case "script approve":
      plan.approveScript(needId(arg), values.note);
      return print("Naskah disetujui. Versi yang disetujui sebelumnya diganti.");
    case "script reject":
      plan.rejectScript(needId(arg), values.note);
      return print("Naskah ditolak.");
    case "render new": {
      const ideaId = needId(arg);
      const { render, reused } = await prepareRender(ideaId, worker.production(), { force: values.force });
      if (reused) {
        print(`Render #${render.id} untuk input ini sudah ada: ${render.dir}/video.mp4 (pakai --force untuk membuat ulang file yang sama).`);
        return;
      }
      if (isBusy(render)) throw new Error(`render #${render.id} sedang ${render.status}`);
      const jobId = enqueuePlanning("render.run", { renderId: render.id, confirmPaid: values["confirm-paid"] || undefined });
      renders.queue(render.id, jobId);
      print(`Render #${render.id} masuk antrean.`);
      if (!(await runNow(jobId))) return;
      const done = renders.get(render.id)!;
      print(`Selesai: ${done.dir}/video.mp4\n  thumbnail: ${done.dir}/thumbnail.png\n  metadata: ${done.dir}/metadata.json`);
      return;
    }
    case "render list":
      for (const r of renders.list(arg === undefined ? undefined : needId(arg))) print(`#${r.id} ide #${r.ideaId} naskah #${r.scriptId} [${r.status}, review ${r.reviewStatus}] ${r.dir ?? "-"}${r.error ? `\n    ${r.error}` : ""}`);
      return;
    case "render show": {
      const r = renders.get(needId(arg));
      if (!r) throw new Error("render tidak ada");
      return print(JSON.stringify(r, null, 2));
    }
    case "review run": {
      const id = needId(arg);
      const { report } = await runQc(id, reviewDeps());
      const s = report.summary;
      for (const c of report.checks.filter((x) => x.status !== "pass")) print(`[${c.status.toUpperCase()}] ${c.title}: ${c.detail}`);
      print(`${s.pass} lulus, ${s.warn} peringatan, ${s.fail} gagal, ${s.manual} butir manual.`);
      print(`Lembar review: ${renders.get(id)!.dir}/review.html (preview.mp4 di folder yang sama)`);
      return;
    }
    case "review show": {
      const id = needId(arg);
      const render = renders.get(id);
      if (!render?.dir) throw new Error("render tidak ada atau belum selesai");
      const sheet = await readFile(path.join(paths.root, render.dir, "review.md"), "utf8").catch(() => {
        throw new Error(`belum ada lembar review; jalankan "review run ${id}"`);
      });
      print(sheet);
      const approval = studio.review.activeApproval(id);
      print(approval ? `Persetujuan aktif #${approval.id} (AI disclosure: ${approval.disclosures.aiGenerated ? "ya" : "tidak"})` : "Belum ada persetujuan aktif.");
      for (const e of studio.review.events(id)) print(`${new Date(e.at).toISOString()} ${e.kind}${e.note ? `: ${e.note}` : ""}`);
      return;
    }
    case "review approve": {
      const flag = values["ai-disclosure"];
      if (flag !== undefined && flag !== "yes" && flag !== "no") throw new Error("--ai-disclosure harus yes atau no");
      const approvalId = await approveRender(needId(arg), { aiDisclosure: flag === undefined ? undefined : flag === "yes", manualChecked: !!values["manual-checked"], acceptWarnings: !!values["accept-warnings"], note: values.note }, reviewDeps());
      return print(`Render disetujui (persetujuan #${approvalId}), terikat pada hash video dan caption ini. Perubahan apa pun membatalkannya.`);
    }
    case "review revise":
      requestRevision(needId(arg), values.note ?? "", reviewDeps());
      return print(`Revisi diminta. Perbaiki naskah (script new <idIde> --feedback "...") lalu buat render baru; render ini tidak bisa disetujui lagi.`);
    case "review reject":
      rejectRender(needId(arg), values.note, reviewDeps());
      return print("Render ditolak.");
    case "review revoke":
      revokeApproval(needId(arg), values.note, reviewDeps());
      return print("Persetujuan dibatalkan; render kembali ke pending.");
    case "review publishable": {
      const id = needId(arg);
      try {
        const p = await requirePublishable(id, reviewDeps());
        print(`Boleh dipublikasikan: ${p.videoFile}\n  caption: ${p.caption}\n  hashtag: ${p.hashtags.join(" ")}\n  label AI: ${p.disclosures.aiGenerated ? "ya" : "tidak"}`);
      } catch (e) {
        print((e as Error).message);
        process.exitCode = 1;
      }
      return;
    }
    case "publish keygen":
      return print(`TOKEN_ENCRYPTION_KEY=${generateKey()}\nSalin baris ini ke .env (jangan commit). Mengganti kunci membuat token tersimpan tidak terbaca; login ulang.`);
    case "publish capabilities": {
      for (const a of Object.values(studio.publishingDeps().adapters)) print(JSON.stringify(a.capabilities, null, 2));
      return;
    }
    case "publish login": {
      const id = need(arg, "id akun");
      const r = await loginAccount(id, (url) => print(`Buka alamat ini di browser dan setujui akses:\n${url}`), studio.publishingDeps(), { analytics: !!values.analytics });
      return print(`Login tersimpan (terenkripsi). Izin: ${r.scope}`);
    }
    case "publish logout": {
      const r = await logoutAccount(need(arg, "id akun"), studio.publishingDeps());
      return print(r.revoked ? "Token dicabut di platform dan dihapus lokal." : "Token dihapus lokal; pencabutan di platform gagal, cabut manual di pengaturan akun Google.");
    }
    case "publish run": {
      const deps = studio.publishingDeps();
      const { publication, created } = await requestPublication({ renderId: needId(arg), accountId: need(values.account, "--account"), privacy: values.privacy, madeForKids: values["made-for-kids"], confirmPublic: !!values["confirm-public"] }, deps);
      print(created ? `Publikasi #${publication.id} dibuat.` : `Publikasi #${publication.id} sudah ada (${publication.status}); tidak dibuat ganda.`);
      return printPublication(await runPublication(publication.id, deps));
    }
    case "publish resume":
      return printPublication(await runPublication(needId(arg), studio.publishingDeps()));
    case "publish retry": {
      studio.publications.retry(needId(arg));
      return printPublication(await runPublication(needId(arg), studio.publishingDeps()));
    }
    case "publish resolve": {
      const id = needId(arg);
      if (values["not-published"]) studio.publications.resolve(id, "not-published");
      else studio.publications.resolve(id, { videoId: need(values["video-id"], "--video-id"), url: need(values["video-url"], "--video-url") });
      return printPublication(studio.publications.get(id)!);
    }
    case "publish list":
      for (const p of studio.publications.list()) print(`#${p.id} render #${p.renderId} ${p.platform}/${p.accountId} [${p.status}] ${p.platformUrl ?? "-"}`);
      return;
    case "publish show":
      return printPublication(studio.publications.get(needId(arg)) ?? (() => { throw new Error("publikasi tidak ada"); })());
    case "schedule add": {
      const { entry, notes } = await addEntry({ renderId: needId(arg), accountId: need(values.account, "--account"), at: values.at, nextSlot: !!values["next-slot"], privacy: values.privacy, madeForKids: values["made-for-kids"], confirmPublic: !!values["confirm-public"] }, studio.schedulingDeps());
      for (const n of notes) print(`catatan: ${n}`);
      return print(`Jadwal #${entry.id}: render #${entry.renderId} -> ${entry.accountId} pada ${formatLocal(entry.scheduledFor, entry.timezone)} (${entry.timezone}). Terbit hanya bila penjadwalan berjalan ("npm run scheduler") dan persetujuan masih berlaku.`);
    }
    case "schedule list":
      for (const e of studio.schedule.list()) print(`#${e.id} render #${e.renderId} ${e.accountId} ${formatLocal(e.scheduledFor, e.timezone)} [${e.status}, percobaan ${e.attempts}]${e.lastError ? `\n    ${e.lastError}` : ""}`);
      return;
    case "schedule calendar": {
      const days = calendar(values.days ? Number(values.days) : 14, values.account, studio.schedulingDeps());
      if (!days.length) return print(`Kosong (zona ${config.schedule.timezone}). Isi config.schedule.slots atau tambah jadwal dengan --at.`);
      print(`Zona waktu: ${config.schedule.timezone}`);
      for (const d of days) {
        print(`${d.date} (${d.weekday})`);
        for (const i of d.items) print(i.kind === "entry" ? `  ${i.time}  #${i.entry.id} render #${i.entry.renderId} ${i.entry.accountId} [${i.entry.status}]` : `  ${i.time}  slot kosong`);
      }
      return;
    }
    case "schedule cancel":
      studio.schedule.cancel(needId(arg));
      return print("Jadwal dibatalkan.");
    case "schedule reschedule": {
      const e = rescheduleEntry(needId(arg), { at: values.at, nextSlot: !!values["next-slot"] }, studio.schedulingDeps());
      return print(`Jadwal #${e.id} dipindah ke ${formatLocal(e.scheduledFor, e.timezone)} (${e.timezone}).`);
    }
    case "schedule tick": {
      const t = tick(studio.schedulingDeps());
      return print(`Terlewat: [${t.missed}] diantrekan: [${t.queued}] dipulihkan: [${t.recovered}]. Pekerjaan dijalankan oleh "npm run scheduler".`);
    }
    case "analytics collect": {
      const r = await collectAnalytics({ analytics: studio.analytics, publishing: studio.publishingDeps() });
      print(`Diambil: [${r.collected}] dilewati (belum waktunya): [${r.skipped}]`);
      for (const u of r.unavailable) print(`  publikasi #${u.publicationId} tidak tersedia: ${u.reason}`);
      for (const e of r.errors) print(`  publikasi #${e.publicationId} gagal: ${e.error}`);
      return;
    }
    case "analytics report": {
      const rows = analyticsReport({ analytics: studio.analytics, publishing: studio.publishingDeps() });
      if (!rows.length) return print("Belum ada publikasi yang terbit.");
      for (const r of rows) {
        print(`Publikasi #${r.publicationId} (${r.platform}) ${r.url ?? ""}`);
        if (!r.latest) { print("  belum ada data: jalankan \"analytics collect\" (butuh login dengan --analytics)"); continue; }
        print(`  diambil ${new Date(r.latest.fetchedAt).toISOString()} dari ${r.latest.source}; hanya angka yang dikembalikan platform`);
        for (const [k, v] of Object.entries(r.latest.metrics)) print(`  ${k}: ${v}${r.previous?.metrics[k] !== undefined ? ` (sebelumnya ${r.previous.metrics[k]} pada ${new Date(r.previous.fetchedAt).toISOString()})` : ""}`);
        if (!Object.keys(r.latest.metrics).length) print("  platform tidak mengembalikan metrik apa pun");
      }
      return;
    }
    default:
      print(HELP);
      if (group && group !== "help") throw new Error(`perintah tidak dikenal: ${positionals.slice(0, 2).join(" ")}`);
  }
};
