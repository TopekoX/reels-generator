/** Publishing: one publication per (render, account), only from an approved render, never sent twice. */
import { stat } from "node:fs/promises";
import type { PlatformAdapter } from "../../adapters/publish/types.ts";
import { PermanentError, RetryableError, SessionExpiredError } from "../../adapters/publish/types.ts";
import type { Publication, PublishingRepo } from "../../db/publishing.ts";
import type { ProjectConfig } from "../config/schema.ts";
import { decrypt, encrypt } from "../crypto.ts";
import { requirePublishable } from "../review/gate.ts";
import type { ReviewDeps } from "../review/types.ts";
import { buildRequest, parseChoices, type ChoiceInput } from "./metadata.ts";

export type PublishingDeps = {
  review: ReviewDeps;
  publications: PublishingRepo;
  adapters: Record<string, PlatformAdapter>;
  config: ProjectConfig;
  env: NodeJS.ProcessEnv;
};

const adapterFor = (platform: string, deps: PublishingDeps): PlatformAdapter => {
  const adapter = deps.adapters[platform];
  if (!adapter) throw new Error(`adapter untuk ${platform} belum ada; yang tersedia: ${Object.keys(deps.adapters).join(", ")}`);
  return adapter;
};

const accountOf = (accountId: string, { config }: PublishingDeps) => {
  const account = config.accounts.find((a) => a.id === accountId);
  if (!account) throw new Error(`akun "${accountId}" tidak ada di config.accounts`);
  return account;
};

/** Signs in and stores the refresh token encrypted. */
export const loginAccount = async (accountId: string, onUrl: (url: string) => void, deps: PublishingDeps, options?: { timeoutMs?: number; analytics?: boolean }) => {
  const account = accountOf(accountId, deps);
  const adapter = adapterFor(account.platform, deps);
  const { refreshToken, scope } = await adapter.login(onUrl, options);
  deps.publications.saveToken(accountId, account.platform, encrypt(refreshToken, deps.env.TOKEN_ENCRYPTION_KEY), scope);
  return { scope };
};

export const logoutAccount = async (accountId: string, deps: PublishingDeps): Promise<{ revoked: boolean }> => {
  const account = accountOf(accountId, deps);
  const stored = deps.publications.token(accountId);
  if (!stored) throw new Error(`akun "${accountId}" belum login`);
  let revoked = true;
  try {
    await adapterFor(account.platform, deps).revoke(decrypt(stored.refreshToken, deps.env.TOKEN_ENCRYPTION_KEY));
  } catch {
    revoked = false; // the local copy is removed anyway
  }
  deps.publications.deleteToken(accountId);
  return { revoked };
};

/**
 * Creates the publication for this render and account, or returns the one that already exists.
 * Refuses unless the render is approved and the person made every required choice.
 */
export const requestPublication = async (
  input: { renderId: number; accountId: string } & ChoiceInput,
  deps: PublishingDeps,
): Promise<{ publication: Publication; created: boolean }> => {
  const { publications } = deps;
  const account = accountOf(input.accountId, deps);
  adapterFor(account.platform, deps);

  const existing = publications.forRender(input.renderId, input.accountId);
  if (existing) return { publication: existing, created: false };

  const publishable = await requirePublishable(input.renderId, deps.review);
  const choices = parseChoices(input, { aiGenerated: publishable.disclosures.aiGenerated, accountHasPublished: publications.hasPublished(input.accountId) });
  if (!publications.token(input.accountId)) throw new Error(`akun "${input.accountId}" belum login; jalankan "publish login ${input.accountId}"`);
  return publications.ensure({ renderId: input.renderId, accountId: input.accountId, platform: account.platform, approvalId: publishable.approval.id, choices });
};

/**
 * Sends (or resumes) one publication. Safe to run again after any interruption: a saved session is asked about first.
 * Throws when the attempt did not finish; the publication's status says what is known.
 */
export const runPublication = async (id: number, deps: PublishingDeps): Promise<Publication> => {
  const { publications } = deps;
  const before = publications.get(id);
  if (!before) throw new Error(`publikasi #${id} tidak ada`);
  if (before.status === "published") return before; // already done: nothing is sent

  // The approval is checked again now, and must still be the one this publication was created under.
  const publishable = await requirePublishable(before.renderId, deps.review);
  if (publishable.approval.id !== before.approvalId) throw new Error("persetujuan render berubah sejak publikasi ini dibuat; buat publikasi baru dari persetujuan yang berlaku");
  const adapter = adapterFor(before.platform, deps);
  const stored = publications.token(before.accountId);
  if (!stored) throw new Error(`akun "${before.accountId}" belum login`);

  const render = deps.review.renders.get(before.renderId)!;
  const idea = deps.review.plan.idea(render.ideaId)!;
  const script = deps.review.plan.script(render.scriptId)!;
  const { request, notes } = buildRequest({ title: idea.title, script: script.script }, before.choices);

  const attempt = publications.begin(id);
  try {
    const accessToken = await adapter.accessToken(decrypt(stored.refreshToken, deps.env.TOKEN_ENCRYPTION_KEY));
    const result = await adapter.upload({
      accessToken,
      file: publishable.videoFile,
      request,
      sessionUri: attempt.sessionUri,
      onSession: (uri, bytes) => publications.saveSession(id, uri, bytes),
    });
    const extra = [...notes];
    if (result.privacy && result.privacy !== before.choices.privacy) extra.push(`privasi diminta ${before.choices.privacy}, tetapi YouTube mengembalikan ${result.privacy}; periksa videonya`);
    publications.published(id, { videoId: result.videoId, url: result.url, privacy: result.privacy, notes: extra });
    return publications.get(id)!;
  } catch (error) {
    const message = (error as Error).message;
    if (error instanceof SessionExpiredError) publications.unknown(id, message);
    else if (error instanceof PermanentError) publications.failed(id, message);
    else if (error instanceof RetryableError) publications.interrupted(id, message);
    else publications.interrupted(id, message); // e.g. token refresh failed: nothing was sent, the session (if any) is kept
    throw error;
  }
};

export const fileSize = (file: string) => stat(file).then((s) => s.size);
