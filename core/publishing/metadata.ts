/** Turns an approved script into what a platform is sent. Pure. */
import type { Script } from "../planning/schema.ts";
import type { Choices } from "../../db/publishing.ts";
import type { PublishRequest } from "../../adapters/publish/types.ts";

export const LIMITS = { title: 100, description: 5000 } as const;

/** The YouTube docs forbid < and > in titles and descriptions. */
const clean = (s: string) => s.replace(/[<>]/g, "").replace(/[ \t]+/g, " ").trim();
const cut = (s: string, max: number) => Array.from(s).slice(0, max).join("").trim();

export const buildRequest = (input: { title: string; script: Pick<Script, "caption" | "hashtags"> }, choices: Choices): { request: PublishRequest; notes: string[] } => {
  const notes: string[] = [];
  const title = clean(input.title);
  if (!title) throw new Error("judul kosong setelah dibersihkan");
  const description = clean([input.script.caption, input.script.hashtags.join(" ")].filter(Boolean).join("\n\n"));
  if (Array.from(title).length > LIMITS.title) notes.push(`judul dipotong menjadi ${LIMITS.title} karakter`);
  if (Array.from(description).length > LIMITS.description) notes.push(`deskripsi dipotong menjadi ${LIMITS.description} karakter`);
  return {
    request: { title: cut(title, LIMITS.title), description: cut(description, LIMITS.description), privacy: choices.privacy, madeForKids: choices.madeForKids, aiGenerated: choices.aiGenerated },
    notes,
  };
};

export type ChoiceInput = { privacy?: string; madeForKids?: string; confirmPublic?: boolean };

/** Checks the choices a person must make explicitly. There are no defaults, on purpose. */
export const parseChoices = (input: ChoiceInput, { aiGenerated, accountHasPublished }: { aiGenerated: boolean; accountHasPublished: boolean }): Choices => {
  if (input.privacy !== "private" && input.privacy !== "unlisted" && input.privacy !== "public") throw new Error("pilih --privacy private, unlisted, atau public; tidak ada nilai bawaan");
  if (input.madeForKids !== "yes" && input.madeForKids !== "no") throw new Error("pilih --made-for-kids yes atau no: pernyataan apakah video ini dibuat untuk anak-anak");
  if (input.privacy === "public" && !input.confirmPublic) throw new Error("video publik langsung terlihat semua orang; ulangi dengan --confirm-public bila yakin");
  if (input.privacy !== "private" && !accountHasPublished) throw new Error("akun ini belum pernah berhasil menerbitkan apa pun; lakukan unggahan uji dengan --privacy private lebih dulu");
  return { privacy: input.privacy, madeForKids: input.madeForKids === "yes", aiGenerated };
};
