import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkAssets } from "./check-assets.ts";

describe("checkAssets", () => {
  it("counts local assets under the base", () => {
    const html = '<script src="/opspilot/assets/a.js"></script><link href="/opspilot/assets/a.css">';
    assert.deepEqual(checkAssets(html, "/opspilot/"), { ok: true, count: 2 });
  });

  it("fails when there are no local assets", () => {
    const html = '<script src="https://cdn.test/a.js"></script><a href="//cdn.test/x"></a><a href="#x"></a><link href="data:,">';
    assert.deepEqual(checkAssets(html, "/opspilot/"), { ok: false, reason: "no-local-assets" });
  });

  it("lists assets outside the base", () => {
    const html = '<script src="/assets/a.js"></script>';
    assert.deepEqual(checkAssets(html, "/ops-pilot-spec-kit/"), {
      ok: false,
      reason: "outside-base",
      outside: ["/assets/a.js"],
    });
  });

  it("counts only local URLs in a mixed page", () => {
    const html =
      '<script src="/b/a.js"></script><script src="https://x.test/y.js"></script><a href="#top"></a><link href="/b/a.css">';
    assert.deepEqual(checkAssets(html, "/b/"), { ok: true, count: 2 });
  });
});
