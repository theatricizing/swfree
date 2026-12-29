import esbuild from "esbuild";
import { writeFileSync } from "fs";

const COMMON = { bundle: true, minify: true, target: "es2020", legalComments: "none" };

async function main() {
  writeFileSync("src/_runtime_src.js", 'export const RUNTIME_SRC = "";\n');

  const rt = await esbuild.build({
    ...COMMON,
    entryPoints: ["src/runtime.js"],
    format: "iife",
    globalName: "swfree",
    write: false,
    outfile: "swfree.runtime.js",
  });
  const RT = rt.outputFiles[0].text;
  writeFileSync("src/_runtime_src.js", "export const RUNTIME_SRC = " + JSON.stringify(RT) + ";\n");

  await esbuild.build({
    ...COMMON,
    entryPoints: ["src/index.js"],
    format: "iife",
    globalName: "SWFree",
    outfile: "dist/swfree.js",
    logLevel: "info",
  });

  writeFileSync("src/_runtime_src.js", 'export const RUNTIME_SRC = "";\n');
}

main().catch((e) => { console.error(e); process.exit(1); });
