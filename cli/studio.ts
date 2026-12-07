/** `npm run studio -- <group> <action>` */
import { openStudio } from "../worker/context.ts";
import { HELP, runCommand } from "./commands.ts";

const argv = process.argv.slice(2);
if (argv.length === 0 || argv.includes("--help")) {
  console.log(HELP);
} else {
  try {
    const studio = await openStudio();
    await runCommand(argv, studio);
    studio.db.close();
  } catch (e) {
    console.error(`Gagal: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
