export type AssetCheck =
  | { ok: true; count: number }
  | { ok: false; reason: "no-local-assets" }
  | { ok: false; reason: "outside-base"; outside: string[] };

/** Pure: local src/href URLs in the HTML must all start with base. */
export function checkAssets(html: string, base: string): AssetCheck {
  const urls = [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((match) => match[1] as string);
  const local = urls.filter((url) => !/^[a-z]+:|^\/\//i.test(url) && !url.startsWith("#"));
  if (local.length === 0) return { ok: false, reason: "no-local-assets" };
  const outside = local.filter((url) => !url.startsWith(base));
  if (outside.length > 0) return { ok: false, reason: "outside-base", outside };
  return { ok: true, count: local.length };
}
