// Vectors the library has no function for: what it does have is checked, and each case is counted as skipped.
import assert from "node:assert/strict";
import { test } from "node:test";
import { harnessContextOf } from "../src/defaults.ts";
import { OverlayTree } from "../src/tree.ts";
import { validate } from "../src/validate.ts";
import type { Document } from "../src/value.ts";
import { cases, obj, runFile, str, strings } from "./support.ts";

test("harness.json: the manifests are valid and a harness's context is right", () => {
  for (const item of cases("harness.json")) {
    const manifest = obj(item.get("manifest")) as unknown as Document;
    const tree = OverlayTree.fromPaths(item.has("files") ? strings(item.get("files")) : []);
    assert.deepEqual(validate(manifest), [], str(item.get("id")));
    assert.deepEqual(
      harnessContextOf(manifest, str(item.get("harness")), tree),
      strings(obj(item.get("expect")).get("context")),
      str(item.get("id")),
    );
  }
});

test("commands.json: the manifests are valid", () => {
  for (const item of cases("commands.json")) {
    for (const manifest of obj(item.get("overlays")).values()) {
      assert.deepEqual(validate(manifest as unknown as Document), [], str(item.get("id")));
    }
  }
});

const unreached = (): never => assert.fail("a skipped case ran");
runFile("harness.json", unreached, () => "no function gives a harness's hints together; its context is checked");
runFile("commands.json", unreached, () => "no function lists the commands overlays expose; the manifests are checked");
