import { readFile } from "node:fs/promises";
import { projectPaths } from "../paths.ts";
import { projectSchema, type ProjectConfig } from "./schema.ts";

/** Reads and validates the project config; errors name the file and the field. */
export const loadProjectConfig = async (file: string = projectPaths().config): Promise<ProjectConfig> => {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new Error(`${file} not found; run "npm run setup"`);
    throw e;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    throw new Error(`${file} is not valid JSON: ${(e as Error).message}`);
  }
  const result = projectSchema.safeParse(json);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `- ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`Invalid project config ${file}:\n${issues.join("\n")}`);
  }
  return result.data;
};
