import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

const MAX_BYTES = 200_000;

/** Reads a file that really lives inside the inbox (symlinks are resolved). Only .txt and .md unless `extensions` says otherwise. */
export const readInboxFile = async (file: string, inbox: string, extensions: string[] = ["txt", "md"]): Promise<{ name: string; text: string }> => {
  if (!new RegExp(`\\.(${extensions.join("|")})$`, "i").test(file)) throw new Error(`hanya file ${extensions.map((e) => `.${e}`).join(" atau ")}: ${file}`);
  const root = await realpath(inbox);
  const target = await realpath(path.resolve(inbox, file)).catch(() => realpath(path.resolve(file))).catch(() => {
    throw new Error(`file tidak ditemukan: ${file} (taruh di ${inbox})`);
  });
  if (!target.startsWith(root + path.sep)) throw new Error(`file harus berada di dalam ${inbox}`);
  if ((await stat(target)).size > MAX_BYTES) throw new Error(`file lebih besar dari ${MAX_BYTES / 1000} KB: ${file}`);
  return { name: path.basename(target), text: await readFile(target, "utf8") };
};
