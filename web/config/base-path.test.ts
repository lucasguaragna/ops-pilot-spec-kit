import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_BASE_PATH, parseBasePath, resolveBasePath } from "./base-path.ts";

describe("parseBasePath", () => {
  it("accepts a project site base", () => {
    assert.deepEqual(parseBasePath("/ops-pilot-spec-kit/"), { ok: true, value: "/ops-pilot-spec-kit/" });
  });

  it("accepts the root", () => {
    assert.deepEqual(parseBasePath("/"), { ok: true, value: "/" });
  });

  const invalid: Array<[string, string]> = [
    ["", "empty"],
    ["opspilot/", "must start with /"],
    ["/opspilot", "must end with /"],
    ["/a//b/", "empty segment"],
    ["/../x/", "dot segment"],
    ["/./x/", "dot segment"],
    ["/a b/", "character not allowed"],
  ];
  for (const [input, why] of invalid) {
    it(`rejects ${JSON.stringify(input)} (${why})`, () => {
      const result = parseBasePath(input);
      assert.equal(result.ok, false);
      if (!result.ok) assert.ok(result.reason.length > 0);
    });
  }
});

describe("resolveBasePath", () => {
  it("defaults when the variable is unset", () => {
    assert.deepEqual(resolveBasePath({}), { ok: true, value: DEFAULT_BASE_PATH });
    assert.equal(DEFAULT_BASE_PATH, "/opspilot/");
  });

  it("validates a set value", () => {
    assert.deepEqual(resolveBasePath({ OPSPILOT_WEB_BASE: "/ops-pilot-spec-kit/" }), {
      ok: true,
      value: "/ops-pilot-spec-kit/",
    });
  });

  it("treats the empty string as set, so invalid", () => {
    assert.equal(resolveBasePath({ OPSPILOT_WEB_BASE: "" }).ok, false);
  });
});
