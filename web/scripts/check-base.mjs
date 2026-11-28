// Fails the build when an asset of dist/index.html is not served under the /opspilot/ base.
import { readFileSync } from "node:fs";

const BASE = "/opspilot/";
const html = readFileSync(new URL("../dist/index.html", import.meta.url), "utf8");
const urls = [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
const local = urls.filter((url) => !/^[a-z]+:|^\/\//i.test(url) && !url.startsWith("#"));
const outside = local.filter((url) => !url.startsWith(BASE));

if (local.length === 0) {
  console.error("check-base: dist/index.html references no local assets");
  process.exit(1);
}
if (outside.length > 0) {
  console.error(`check-base: assets outside ${BASE}: ${outside.join(", ")}`);
  process.exit(1);
}
console.log(`check-base: ${local.length} assets under ${BASE}`);
