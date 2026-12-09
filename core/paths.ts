import path from "node:path";
import { fileURLToPath } from "node:url";

/** Repository root of this clone, independent of the current directory. */
export const ROOT = fileURLToPath(new URL("..", import.meta.url));

export const projectPaths = (root: string = ROOT) => {
  const workspace = path.join(root, "workspace");
  return {
    root,
    config: path.join(root, "config", "project.json"),
    configExample: path.join(root, "config", "project.example.json"),
    env: path.join(root, ".env"),
    envExample: path.join(root, ".env.example"),
    workspace,
    dirs: ["db", "jobs", "renders", "logs", "inbox", "research"].map((d) => path.join(workspace, d)),
    database: path.join(workspace, "db", "studio.sqlite"),
    logs: path.join(workspace, "logs"),
    /** User reference files and transcripts. */
    inbox: path.join(workspace, "inbox"),
    reports: path.join(workspace, "research"),
    renders: path.join(workspace, "renders"),
    /** Static files for the renderer: images, fonts, music and cached narration. */
    publicDir: path.join(root, "public"),
    /** Style manifests: config/styles/<name>.json. */
    styles: path.join(root, "config", "styles"),
  };
};
