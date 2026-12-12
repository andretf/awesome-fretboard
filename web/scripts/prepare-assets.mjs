import { cpSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = path.join(root, "node_modules/@coderline/alphatab");
const target = path.join(root, "public/alphatab");
mkdirSync(target, { recursive: true });

for (const name of ["alphaTab.min.js", "font", "soundfont"]) {
  cpSync(path.join(source, "dist", name), path.join(target, name), {
    recursive: true,
  });
}
cpSync(path.join(source, "LICENSE"), path.join(target, "LICENSE"));
