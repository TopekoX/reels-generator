/** Publishing against a local stand-in for YouTube. This proves our protocol handling, NOT that real YouTube accepts it. */
import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { YOUTUBE_CAPABILITIES } from "../adapters/publish/youtube";
import { decrypt, encrypt, generateKey } from "../core/crypto";
import { redact } from "../core/log";
import { buildRequest, parseChoices } from "../core/publishing/metadata";
import { loginAccount, logoutAccount, requestPublication, runPublication } from "../core/publishing/run";
import { runQc } from "../core/review/qc";
import { key, publishing } from "./publishing-fixtures";

describe("crypto and redaction", () => {
  it("round-trips, and a wrong key or tampering fails without leaking", () => {
    const stored = encrypt("refresh-secret", key);
    expect(stored).not.toContain("refresh-secret");
    expect(decrypt(stored, key)).toBe("refresh-secret");
    expect(() => decrypt(stored, generateKey())).toThrow("tidak bisa dibuka");
    expect(() => encrypt("x", undefined)).toThrow("TOKEN_ENCRYPTION_KEY");
    expect(() => encrypt("x", "short")).toThrow("32 byte");
  });
  it("redacts upload sessions and bearer tokens in logs", () => {
    const out = JSON.stringify(redact({ msg: "PUT https://x/upload?uploadType=resumable&upload_id=SESS123 Bearer abc.def" }));
    expect(out).not.toContain("SESS123");
    expect(out).not.toContain("abc.def");
  });
});

describe("metadata and choices", () => {
  const script = { caption: "Halo <b>dunia</b>", hashtags: ["#a", "#b"] };
  it("strips angle brackets and truncates with a note", () => {
    const { request, notes } = buildRequest({ title: "A<B>".padEnd(120, "x"), script }, { privacy: "private", madeForKids: false, aiGenerated: true });
    expect(request.title).not.toMatch(/[<>]/);
    expect(Array.from(request.title)).toHaveLength(100);
    expect(request.description).not.toMatch(/[<>]/);
    expect(notes[0]).toContain("judul dipotong");
  });
  it("has no defaults: each choice must be explicit", () => {
    const env = { aiGenerated: false, accountHasPublished: true };
    expect(() => parseChoices({ madeForKids: "no" }, env)).toThrow("--privacy");
    expect(() => parseChoices({ privacy: "private" }, env)).toThrow("--made-for-kids");
    expect(() => parseChoices({ privacy: "public", madeForKids: "no" }, env)).toThrow("--confirm-public");
    expect(parseChoices({ privacy: "public", madeForKids: "no", confirmPublic: true }, env).privacy).toBe("public");
  });
  it("requires a private test before an account's first non-private upload", () => {
    expect(() => parseChoices({ privacy: "unlisted", madeForKids: "no" }, { aiGenerated: false, accountHasPublished: false })).toThrow("unggahan uji");
    expect(parseChoices({ privacy: "private", madeForKids: "yes" }, { aiGenerated: true, accountHasPublished: false })).toEqual({ privacy: "private", madeForKids: true, aiGenerated: true });
  });
  it("does not claim real-account verification", () => expect(YOUTUBE_CAPABILITIES.verifiedWithRealAccount).toBe(false));
});

describe("nothing is published before approval", () => {
  it("refuses at every stage and never contacts the platform", async () => {
    const p = await publishing();
    await p.signIn();
    await expect(requestPublication(p.ask, p.deps)).rejects.toThrow("publikasi ditolak");
    await runQc(p.id, p.reviewDeps);
    await expect(requestPublication(p.ask, p.deps)).rejects.toThrow("publikasi ditolak");
    expect(p.publications.list()).toEqual([]);
    expect(p.yt.videos).toHaveLength(0);
    expect(p.yt.log.some((l) => l.includes("/upload"))).toBe(false);
  });
  it("refuses to send if the approval is revoked or the video changes after the request", async () => {
    const p = await publishing();
    await p.signIn();
    await p.approve();
    const { publication } = await requestPublication(p.ask, p.deps);
    await writeFile(p.video(), "tampered");
    await expect(runPublication(publication.id, p.deps)).rejects.toThrow("publikasi ditolak");
    expect(p.yt.videos).toHaveLength(0);
  });
  it("requires login first", async () => {
    const p = await publishing();
    await p.approve();
    await expect(requestPublication(p.ask, p.deps)).rejects.toThrow("belum login");
  });
  it("rejects an unknown account", async () => {
    const p = await publishing();
    await p.approve();
    await expect(requestPublication({ ...p.ask, accountId: "nope" }, p.deps)).rejects.toThrow("tidak ada di config");
  });
});

describe("login", () => {
  it("stores the refresh token encrypted, and logout removes it and revokes", async () => {
    const p = await publishing();
    await p.signIn();
    const raw = p.publications.token("yt-test")!.refreshToken;
    expect(raw).not.toContain("refresh-SECRET-1");
    expect(decrypt(raw, key)).toBe("refresh-SECRET-1");
    expect(await logoutAccount("yt-test", p.deps)).toEqual({ revoked: true });
    expect(p.publications.token("yt-test")).toBeUndefined();
    expect(p.yt.state.revoked).toBe(1);
  });
  it("ignores a callback with the wrong state", async () => {
    const p = await publishing();
    const result = loginAccount(
      "yt-test",
      async (url) => {
        const redirect = new URL(url).searchParams.get("redirect_uri")!;
        const bad = await fetch(`${redirect}/?code=evil&state=wrong`);
        expect(bad.status).toBe(400);
        await fetch(`${redirect}/?code=abc&state=${new URL(url).searchParams.get("state")}`);
      },
      p.deps,
    );
    await expect(result).resolves.toBeDefined();
    expect(p.yt.state.logins).toBe(1);
  });
});

describe("upload and duplicate prevention", () => {
  const upload = async (p: Awaited<ReturnType<typeof publishing>>) => {
    await p.signIn();
    await p.approve();
    return (await requestPublication(p.ask, p.deps)).publication;
  };

  it("publishes once, saves the video ID, and sends what was chosen", async () => {
    const p = await publishing();
    const pub = await upload(p);
    const done = await runPublication(pub.id, p.deps);
    expect(done).toMatchObject({ status: "published", platformVideoId: "vid1", platformUrl: "https://www.youtube.com/watch?v=vid1", privacyActual: "private" });
    expect(p.yt.videos).toHaveLength(1);
    expect(p.yt.videos[0].body.length).toBe(300_000);
    expect(p.yt.videos[0].meta.status).toEqual({ privacyStatus: "private", selfDeclaredMadeForKids: false, containsSyntheticMedia: true });
    expect(p.yt.videos[0].meta.snippet.title).toBe("Kontainer");
  });

  it("a second request and a second run create nothing new", async () => {
    const p = await publishing();
    const pub = await upload(p);
    await runPublication(pub.id, p.deps);
    const again = await requestPublication({ ...p.ask, privacy: "public", confirmPublic: true }, p.deps);
    expect(again).toMatchObject({ created: false, publication: { id: pub.id, status: "published" } });
    const calls = p.yt.log.length;
    await runPublication(pub.id, p.deps);
    expect(p.yt.log).toHaveLength(calls);
    expect(p.yt.videos).toHaveLength(1);
    expect(p.publications.list()).toHaveLength(1);
  });

  it("resumes an interrupted upload from the platform's offset instead of starting over", async () => {
    const p = await publishing();
    const pub = await upload(p);
    p.yt.state.behavior = { dropAfter: 100_000 };
    await expect(runPublication(pub.id, p.deps)).rejects.toThrow();
    expect(p.publications.get(pub.id)).toMatchObject({ status: "uploading", sessionUri: expect.stringContaining("upload_id=1") });
    p.yt.state.behavior = {};
    const done = await runPublication(pub.id, p.deps);
    expect(done.status).toBe("published");
    expect(p.yt.videos).toHaveLength(1);
    expect(p.yt.videos[0].body.length).toBe(300_000);
    expect(p.yt.log.filter((l) => l.startsWith("POST /upload"))).toHaveLength(1); // one session only
  });

  it("recovers a video whose final response was lost, without a second upload", async () => {
    const p = await publishing();
    const pub = await upload(p);
    p.yt.state.behavior = { dropResponse: true };
    await expect(runPublication(pub.id, p.deps)).rejects.toThrow();
    expect(p.publications.get(pub.id)!.status).toBe("uploading");
    expect(p.yt.videos).toHaveLength(1);
    p.yt.state.behavior = {};
    const done = await runPublication(pub.id, p.deps);
    expect(done).toMatchObject({ status: "published", platformVideoId: "vid1" });
    expect(p.yt.videos).toHaveLength(1);
  });

  it("an expired session leaves the outcome unknown and blocks re-upload until the person decides", async () => {
    const p = await publishing();
    const pub = await upload(p);
    p.yt.state.behavior = { dropResponse: true };
    await expect(runPublication(pub.id, p.deps)).rejects.toThrow();
    p.yt.state.behavior = { expire: true };
    await expect(runPublication(pub.id, p.deps)).rejects.toThrow("kedaluwarsa");
    expect(p.publications.get(pub.id)!.status).toBe("unknown");
    p.yt.state.behavior = {};
    await expect(runPublication(pub.id, p.deps)).rejects.toThrow("tidak diketahui");
    expect(p.yt.videos).toHaveLength(1);
    p.publications.resolve(pub.id, { videoId: "vid1", url: "https://www.youtube.com/watch?v=vid1" });
    expect(p.publications.get(pub.id)).toMatchObject({ status: "published", platformVideoId: "vid1" });
    expect(p.publications.get(pub.id)!.notes.join()).toContain("tidak diverifikasi");
  });

  it("'not published' reopens the publication for a fresh session", async () => {
    const p = await publishing();
    const pub = await upload(p);
    p.yt.state.behavior = { expire: true };
    p.publications.interrupted(pub.id, "x");
    p.publications.saveSession(pub.id, `${p.yt.base}/upload/session?upload_id=99`, 300_000);
    await expect(runPublication(pub.id, p.deps)).rejects.toThrow("kedaluwarsa");
    p.publications.resolve(pub.id, "not-published");
    p.yt.state.behavior = {};
    expect((await runPublication(pub.id, p.deps)).status).toBe("published");
    expect(p.yt.videos).toHaveLength(1);
  });

  it("a platform refusal is 'failed', creates nothing, and can be retried", async () => {
    const p = await publishing();
    const pub = await upload(p);
    p.yt.state.behavior = { status: 403 };
    await expect(runPublication(pub.id, p.deps)).rejects.toThrow("forbidden");
    expect(p.publications.get(pub.id)).toMatchObject({ status: "failed", sessionUri: null });
    expect(p.yt.videos).toHaveLength(0);
    p.yt.state.behavior = {};
    await expect(runPublication(pub.id, p.deps)).rejects.toThrow("publish retry"); // not silently retried
    p.publications.retry(pub.id);
    expect((await runPublication(pub.id, p.deps)).status).toBe("published");
    expect(p.yt.videos).toHaveLength(1);
  });

  it("records when the platform returns a different privacy than requested", async () => {
    const p = await publishing();
    const pub = await upload(p);
    p.yt.state.behavior = { wrongPrivacy: "public" };
    const done = await runPublication(pub.id, p.deps);
    expect(done.notes.join()).toContain("tetapi YouTube mengembalikan public");
  });

  it("refuses a session address that points to another host", async () => {
    const p = await publishing();
    const pub = await upload(p);
    p.publications.saveSession(pub.id, "http://evil.example/upload?upload_id=1", 300_000);
    await expect(runPublication(pub.id, p.deps)).rejects.toThrow("bukan milik YouTube");
    expect(p.yt.videos).toHaveLength(0);
  });

  it("the database allows one publication per render and account", async () => {
    const p = await publishing();
    const pub = await upload(p);
    expect(() => p.db.prepare("INSERT INTO publications (render_id, account_id, platform, approval_id, choices, created_at, updated_at) VALUES (?, 'yt-test', 'youtube', 1, '{}', 0, 0)").run(pub.renderId)).toThrow();
  });
});
