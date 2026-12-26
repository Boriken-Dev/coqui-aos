import assert from "node:assert/strict";
import { test } from "node:test";
import { type TreeEntry, digestEntries } from "../src/digest.ts";
import { AosError } from "../src/error.ts";
import { Source } from "../src/source.ts";
import { arr, bytesOf, decode64, obj, runFile, show, str, utf8 } from "./support.ts";
import type { Json } from "./support.ts";

runFile("digest.json", (item) => {
  const entries: Array<[Uint8Array[], TreeEntry]> = [];
  for (const entry of arr(item.get("tree"))) {
    const row = obj(entry);
    const encoded = row.get("path_base64");
    const path = typeof encoded === "string" ? decode64(encoded) : utf8(str(row.get("path")));
    const type = typeof row.get("type") === "string" ? str(row.get("type")) : "file";
    const parts: Uint8Array[] = [];
    let from = 0;
    for (let at = 0; at <= path.length; at += 1) {
      if (at === path.length || path[at] === 0x2f) {
        parts.push(path.subarray(from, at));
        from = at + 1;
      }
    }
    const kind: TreeEntry =
      type === "dir"
        ? { kind: "directory" }
        : type === "symlink"
          ? { kind: "symlink" }
          : type === "special"
            ? { kind: "special" }
            : { kind: "file", bytes: bytesOf(row) };
    entries.push([parts, kind]);
  }
  const expect = obj(item.get("expect"));
  try {
    const tree = digestEntries(entries);
    const lines = tree.lines().map((line) => new TextDecoder().decode(line));
    assert.equal(
      show({ digest: tree.digest.toString(), lines }),
      show({ digest: expect.get("digest"), lines: expect.get("lines") }),
      "digest",
    );
  } catch (error) {
    if (!(error instanceof AosError)) throw error;
    assert.equal(error.class, expect.get("error"), error.message);
  }
});

runFile(
  "archive.json",
  (item) => {
    const entries = arr(item.get("members")).map((member): [string[], TreeEntry] => {
      const row = obj(member);
      const type = row.has("type") ? str(row.get("type")) : "file";
      const name = type === "dir" ? str(row.get("name")).replace(/\/$/, "") : str(row.get("name"));
      const kind: TreeEntry =
        type === "dir"
          ? { kind: "directory" }
          : type === "special"
            ? { kind: "special" }
            : type === "file"
              ? { kind: "file", bytes: utf8(str(row.get("text"))) }
              : { kind: "symlink" };
      return [name.split("/"), kind];
    });
    const expect = obj(item.get("expect"));
    let got: Record<string, unknown>;
    try {
      const tree = digestEntries(entries);
      got = { digest: tree.digest.toString(), lines: tree.lines().map((line) => new TextDecoder().decode(line)) };
    } catch (error) {
      if (!(error instanceof AosError)) throw error;
      got = { error: error.class };
    }
    const wanted = expect.has("error") ? { error: expect.get("error") } : { digest: expect.get("digest"), lines: expect.get("lines") };
    assert.equal(show(got), show(wanted));
  },
  (item) =>
    obj(item.get("expect")).get("error") === "name-mismatch"
      ? "no function compares the two names an archive's format holds"
      : undefined,
);

test("an entry of any kind that leaves the root is refused", () => {
  const kinds: TreeEntry[] = [{ kind: "directory" }, { kind: "symlink" }, { kind: "file", bytes: utf8("x") }];
  for (const name of ["../evil", "..", ".", "a//b", "a/../../b", "/etc", "C:/evil", "C:", "..\\evil", ".git/../../evil"]) {
    for (const kind of kinds) {
      assert.throws(
        () => digestEntries([[name.split("/"), kind]]),
        (error: AosError) => error.class === "invalid-name" && error.subject === name,
      );
    }
  }
  const inside = digestEntries([
    [["a", "b"], { kind: "directory" }],
    [["..a", "b."], { kind: "directory" }],
    [[".git", "config"], { kind: "file", bytes: utf8("x") }],
    [[], { kind: "directory" }],
  ]);
  assert.equal(inside.files.size, 0);
});

runFile("source.json", (item) => {
  const expect = obj(item.get("expect"));
  const hasError = expect.has("error");
  let source: Source | undefined;
  try {
    source = Source.parse(str(item.get("source")));
  } catch (error) {
    if (error instanceof AosError && hasError) return;
    throw error;
  }
  assert.ok(!hasError, `parsed ${source.shown()}`);
  const got = new Map<string, Json>([
    ["kind", source.kind],
    ["location", source.location],
    ["ref", source.reference ?? null],
    ["path", source.path ?? null],
  ]);
  assert.equal(show(Object.fromEntries([...got].sort())), show(Object.fromEntries([...expect].sort())));
});
