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
  const encoding = "a comment that declares an encoding other than UTF-8";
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
    ["# coding: utf-7\nx==1\n", false, encoding, 1],
    ["\n# vim: set fileencoding=latin-1 :\n", false, encoding, 2],
  ] as const) {
    const error = refusal(text, locked);
    assert.deepEqual([error?.subject, error?.line], [why, line], JSON.stringify(text));
  }
  assert.equal(refusal("a; 'x' not in os_name and (b == \"-c\" or c ~= '1')\n", false), undefined);
  assert.equal(refusal("# -*- coding: UTF-8 -*-\na\n# coding: latin-1\n", false), undefined);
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
  ]) {
    refusal(text, false);
  }
  assert.ok(performance.now() - started < 10_000);
});
