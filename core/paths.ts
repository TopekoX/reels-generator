import path from "node:path";
import { fileURLToPath } from "node:url";

/** Repository root of this clone, independent of the current directory. */
export const ROOT = fileURLToPath(new URL("..", import.meta.url));

export const projectPaths = (root: string = ROOT) => {
  const workspace = path.join(root, "workspace");
  return {
    config: path.join(root, "config", "project.json"),
    configExample: path.join(root, "config", "project.example.json"),
    env: path.join(root, ".env"),
    envExample: path.join(root, ".env.example"),
    workspace,
    dirs: ["db", "jobs", "renders", "logs"].map((d) => path.join(workspace, d)),
    database: path.join(workspace, "db", "studio.sqlite"),
    logs: path.join(workspace, "logs"),
  };
};
