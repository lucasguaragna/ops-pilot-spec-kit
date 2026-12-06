// Fails the build when an asset of dist/index.html is not served under the configured base.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveBasePath } from "../config/base-path.ts";
import { checkAssets } from "../config/check-assets.ts";

const base = resolveBasePath(process.env);
if (!base.ok) {
  console.error(`check-base: ${base.reason}`);
  process.exit(1);
}

const html = readFileSync(resolve(import.meta.dirname, "../dist/index.html"), "utf8");
const result = checkAssets(html, base.value);

if (result.ok) {
  console.log(`check-base: ${result.count} assets under ${base.value}`);
} else if (result.reason === "no-local-assets") {
  console.error("check-base: dist/index.html references no local assets");
  process.exit(1);
} else {
  console.error(`check-base: assets outside ${base.value}: ${result.outside.join(", ")}`);
  process.exit(1);
}
