import assert from "node:assert/strict";
import { inspect } from "node:util";
import { test } from "node:test";
import { composedEnvironment, effective, serverEnvironment } from "../src/apply.ts";
import { compositionOrder, resolve } from "../src/compose.ts";
import { Environment, Facts } from "../src/environment.ts";
import { AosError } from "../src/error.ts";
import { OverlayTree } from "../src/tree.ts";
import { type Document, fromPlain } from "../src/value.ts";
import { valuesEqual } from "../src/value.ts";
import { factsOf, stringMap } from "./env_support.ts";
import { treeOf } from "./g2_support.ts";
import { type Json, obj, runFile, show, str, strings } from "./support.ts";

runFile("servers.json", (item) => {
  const raw = obj(item.get("facts"));
  const overlays = new Map([...obj(item.get("overlays"))].map(([name, given]) => [name, given as unknown as Document]));
  const shared = factsOf(raw);
  const files = item.get("files");
  const active = compositionOrder(overlays, resolve(overlays, strings(item.get("requested"))).installOrder).map((name) => {
    const own = files instanceof Map ? files.get(name) : undefined;
    const facts = shared.with({
      identity: name,
      root: str(obj(raw.get("roots")).get(name)),
      tree: own === undefined ? OverlayTree.empty() : treeOf(own),
    });
    return [overlays.get(name)!, facts] as const;
  });
  const base = new Environment([...stringMap(raw.get("base_env"))], raw.get("os") === "windows");
  const composed = composedEnvironment(active, base, new Map(), []);
  assert.ok(composed.env !== undefined);
  const [manifest, facts] = active.find(([, each]) => each.identity === str(item.get("identity")))!;
  let got: Map<string, Json>;
  try {
    const result = serverEnvironment(composed.env, manifest, facts, str(item.get("server")));
    got = new Map<string, Json>([
      ["env", new Map(result.env.values())],
      ["ungranted", result.ungranted],
    ]);
  } catch (error) {
    if (!(error instanceof AosError)) throw error;
    got = new Map<string, Json>([
      ["error", error.class],
      ["subject", error.subject],
    ]);
  }
  if (!valuesEqual(got as never, item.get("expect") as never)) throw new Error(`got ${show(got)}`);
});

function manifest(server: Record<string, unknown> = {}): Document {
  return fromPlain({ mcp: { servers: [{ name: "docs", transport: "stdio", command: "node", ...server }] } }) as Document;
}

const facts = new Facts("linux", {
  root: "/ov/tools",
  identity: "tools",
  hostEnv: new Map([
    ["DOCS_TOKEN", "s3cret"],
    ["EMPTY", ""],
  ]),
  grants: new Map([
    ["env", ["DOCS_TOKEN", "EMPTY"]],
    ["secret", ["docs"]],
  ]),
  secrets: new Map([["docs", "s3cret"]]),
});

test("names are what the server's own entries set", () => {
  const session = new Environment([
    ["HOME", "/home/u"],
    ["MODE", "session"],
  ]);
  const env = {
    MODE: { value: "x", if_unset: true },
    LEFT: { provider: "env", key: "NOT_GRANTED", optional: true },
    TOKEN: { secret: "docs" },
    PATH: "/bin",
    EMPTY: "entry",
  };
  const result = serverEnvironment(session, manifest({ env, env_passthrough: ["DOCS_TOKEN", "EMPTY", "OTHER"] }), facts, "docs");
  assert.deepEqual(result.names, ["DOCS_TOKEN", "EMPTY", "TOKEN", "PATH"]);
  assert.equal(result.env.get("EMPTY"), "entry");
  assert.deepEqual(result.ungranted, ["env:NOT_GRANTED", "env:OTHER"]);
  assert.deepEqual(result.nonDefaults, [
    { id: "env-passthrough", subject: "DOCS_TOKEN" },
    { id: "env-passthrough", subject: "EMPTY" },
    { id: "env-sensitive", subject: "PATH" },
    { id: "secret-read", subject: "secret:docs" },
  ]);
  assert.ok(result.env.isSecret("TOKEN") && result.env.isSecret("DOCS_TOKEN"));
  assert.ok(!(inspect(result, { depth: 9, showHidden: true }) + JSON.stringify(result)).includes("s3cret"));
  assert.deepEqual(session.values(), [
    ["HOME", "/home/u"],
    ["MODE", "session"],
  ]);
});

test("only a declared stdio server has an environment", () => {
  const remote = fromPlain({ mcp: { servers: [{ name: "docs", transport: "streamable-http", url: "https://x.example" }] } }) as Document;
  for (const [given, name] of [
    [manifest(), "other"],
    [remote, "docs"],
    [new Map() as Document, "docs"],
  ] as const) {
    assert.throws(
      () => serverEnvironment(new Environment(), given, facts, name),
      (error: AosError) => error.class === "unresolved-reference" && error.subject === name,
    );
  }
});

test("an error names the variable and holds no secret", () => {
  process.env["AOS_TEST_NOT_GIVEN"] = "from the process";
  for (const text of ["${DOCS_TOKEN}", "${AOS_TEST_NOT_GIVEN}"]) {
    assert.throws(
      () => serverEnvironment(new Environment(), manifest({ env: { MODE: text }, env_passthrough: ["DOCS_TOKEN"] }), facts, "docs"),
      (error: AosError) => error.subject === "MODE" && !inspect(error).includes("s3cret"),
    );
  }
  delete process.env["AOS_TEST_NOT_GIVEN"];
});

test("an env entry that leaves the overlay is refused", () => {
  for (const [env, subject] of [
    [{ X: { path: "../x" } }, "../x"],
    [{ X: { path: "/etc/x" } }, "/etc/x"],
    [{ "A=B": "x" }, "A=B"],
  ] as const) {
    for (const run of [
      () => effective(fromPlain({ env }) as Document, facts),
      () => serverEnvironment(new Environment(), manifest({ env }), facts, "docs"),
    ]) {
      assert.throws(run, (error: AosError) => error.class === "invalid-reference" && error.subject === subject);
    }
  }
});
