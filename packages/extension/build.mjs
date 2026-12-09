import * as esbuild from "esbuild";
import fs from "node:fs";

const watch = process.argv.includes("--watch");
fs.rmSync("dist", { recursive: true, force: true });
fs.mkdirSync("dist", { recursive: true });
fs.cpSync("public", "dist", { recursive: true });

const ctx = await esbuild.context({
  entryPoints: { background: "src/background.ts", content: "src/content.ts", sidepanel: "src/sidepanel.ts" },
  bundle: true,
  format: "iife", // content scripts can't be ES modules
  target: "chrome120",
  outdir: "dist",
  sourcemap: "inline",
  logLevel: "info",
});
if (watch) await ctx.watch();
else {
  await ctx.rebuild();
  await ctx.dispose();
}
