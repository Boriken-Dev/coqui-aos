import assert from "node:assert/strict";
import { test } from "node:test";
import { environments } from "../src/compose.ts";
import { PartialLock, dependenciesOf } from "../src/defaults.ts";
import { AosError } from "../src/error.ts";
import { checkRequirements } from "../src/requirements.ts";
import { OverlayTree } from "../src/tree.ts";
import { obj, runFile, str } from "./support.ts";

const FILE = "lib/python/requirements.txt";
const HASH = ` --hash=sha256:${"0a".repeat(32)}`;

function refusal(text: string, locked: boolean): AosError | undefined {
  try {
    checkRequirements(text, locked);
    return undefined;
  } catch (error) {
    if (error instanceof AosError) return error;
    throw error;
  }
}

runFile("requirements.json", (item) => {
  const error = refusal(str(item.get("text")), item.get("locked") === true);
  assert.equal(error?.class, obj(item.get("expect")).get("error"), error?.message);
});

test("a refused requirements line is named by its reason and number", () => {
  const shape = "not a name with its extras, versions and marker";
  const digest = "a hash that is not an algorithm and a digest";
  const sha256 = "a hash that is not sha256: and 64 hexadecimal digits";
  for (const [text, locked, why, line] of [
    ["-r other.txt\n", false, "an option, and only requirements are read", 1],
    ["pkg==1 --index-url=https://u:p@host\n", false, "an option other than --hash", 1],
    ['pkg; python_version < "3 -r x"\n', false, "an option other than --hash", 1],
    ["pkg==1+a.zip\n", false, "the name of an archive, which pip would install as a file", 1],
    ["pkg; python_version\n", false, shape, 1],
    ["pkg; (python_version < '4'\n", false, shape, 1],
    [`pkg==1\t${HASH.trim()}\n`, false, shape, 1],
    [`pkg===1${HASH}\n`, true, "a requirement not pinned with ==", 1],
    [`pkg==1,<2${HASH}\n`, true, "a requirement not pinned with ==", 1],
    ["pkg==1\n", true, "a requirement without a hash", 1],
    [`a==1 \\\n${HASH}\n\nb==1 \\\n -r x\n`, false, "an option other than --hash", 4],
    ["pkg==1 --hash\n", false, digest, 1],
    ["pkg==1 --hash -r\n", false, digest, 1],
    ["pkg==1 --hash=sha256\n", false, digest, 1],
    [`pkg==1 --hash=md5:${"ab".repeat(16)}\n`, true, sha256, 1],
    [`pkg==1${HASH} --hash=sha256:abcd\n`, true, sha256, 1],
    ["pkg (>=1\n", false, shape, 1],
    ["pkg >=1)\n", false, shape, 1],
    ["pkg[a,]\n", false, shape, 1],
    ["pkg; os_name == '${HOME}'\n", false, "a variable, which pip would expand", 1],
    ["pkg; os_name == 'x' @ https://example.com/x.whl\n", false, shape, 1],
    ["\ufeff-r more.txt\n", false, "an option, and only requirements are read", 1],
  ] as const) {
    const error = refusal(text, locked);
    assert.deepEqual([error?.subject, error?.line], [why, line], JSON.stringify(text));
  }
  assert.equal(refusal("a; 'x' not in os_name and (b == \"-c\" or c ~= '1')\n", false), undefined);
  assert.equal(refusal("# -*- coding: UTF-8 -*-\na\n# coding: latin-1\n", false), undefined);
});

test("versions in parentheses pass", () => {
  assert.equal(refusal("requests (>=2.0)\nrich[dev](>=13, <14) ; python_version >= '3.9'\nx ()\n", false), undefined);
  assert.equal(refusal(`requests (==2.0)${HASH}\n`, true), undefined);
});

test("a comment naming any encoding is a comment", () => {
  for (const encoding of ["ascii", "utf_8", "latin-1", "utf-7"]) {
    assert.equal(refusal(`# coding: ${encoding}\nx==1\n`, false), undefined);
    assert.equal(refusal(`#!/bin/true\n# -*- coding: ${encoding} -*-\nx==1\n`, false), undefined);
  }
});

test("a hash after a space, and any algorithm outside a lock, pass", () => {
  const spaced = `a==1 --hash sha256:${"0a".repeat(32)}\n`;
  assert.equal(refusal(spaced, false), undefined);
  assert.equal(refusal(spaced, true), undefined);
  assert.equal(refusal(`a==1 --hash=sha512:${"ab".repeat(64)} --hash=md5:abcd\n`, false), undefined);
  assert.equal(refusal("a==1 --hash=sha256:abcd\n", false), undefined);
});

test("empty extras pass", () => {
  assert.equal(refusal("foo[]\nbar[ ]>=1\n", false), undefined);
});

test("a marker string holds any character", () => {
  for (const text of [
    "a; platform_version == '/:;#@?[]{}$%^&|`~=+<>! x'\n",
    'a; platform_release == "x@https://y"\n',
    "a; os_name == \"it's\" and 'say \"hi\"' in platform_version\n",
  ]) {
    assert.equal(refusal(text, false), undefined, text);
  }
});

test("a leading byte-order mark is dropped", () => {
  assert.equal(refusal("\ufeffrequests==2.32.3\n", false), undefined);
  assert.equal(refusal("\ufeff# tools\nrequests\n", false), undefined);
});

test("a hidden requirement counts for the lock and for the pins", () => {
  const tree = (text: string): OverlayTree => OverlayTree.fromTexts([[FILE, text]]);
  // The comment ends at its own line, so `b` is a requirement, and one without a hash.
  assert.throws(() => dependenciesOf(new Map(), tree(`a==1${HASH}\n# note \\\nb==2\n`), "linux"), PartialLock);
  const got = environments(
    new Map([["one", new Map()], ["two", new Map()]]),
    ["one", "two"],
    new Map([["one", tree("# note \\\nb==2\n")], ["two", tree("a # note\rB==3\n")]]),
    "linux",
    [],
  );
  assert.deepEqual(got.blocked, ["one", "two"]);
});

test("a hostile requirements file is read in linear time", () => {
  const many = 100_000;
  const started = performance.now();
  for (const text of [
    `a${" ".repeat(many)}b`,
    `a${"#".repeat(many)}`,
    "a -".repeat(many),
    `a; '${"'\"".repeat(many)}`,
    `a; ${"(".repeat(many)}`,
    `a[${"b,".repeat(many)}`,
    `a${"==1,".repeat(many)}`,
    `#${"coding:".repeat(many)}`,
    "a\\\n".repeat(many),
    `a (${">=1,".repeat(many)}`,
    `a${" --hash".repeat(many)}`,
    `a; '${"@".repeat(many)}`,
  ]) {
    refusal(text, false);
  }
  assert.ok(performance.now() - started < 10_000);
});
