import assert from "node:assert/strict";
import { test } from "node:test";
import { contextFiles } from "../src/project_context.ts";
import type { FileKind, FileSystem, Metadata } from "../src/fs.ts";
import { arr, cases, obj, str, strings } from "./support.ts";

/** The case's files, and the directories above them, as a filesystem. */
class Memory implements FileSystem {
  readonly entries = new Map<string, FileKind>();

  constructor(files: string[]) {
    for (const path of files) {
      for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) {
        this.entries.set(path.slice(0, at), "directory");
      }
      this.entries.set(path, "file");
    }
  }

  metadata(path: string): Metadata {
    const kind = this.entries.get(path);
    if (kind === undefined) throw new Error("not found");
    return { kind, len: 0 };
  }

  read(): Uint8Array {
    return new Uint8Array();
  }

  list(path: string): string[] {
    if (this.entries.get(path) !== "directory") throw new Error("not found");
    return [...this.entries.keys()]
      .filter((entry) => entry.lastIndexOf("/") > 0 && entry.slice(0, entry.lastIndexOf("/")) === path)
      .map((entry) => entry.slice(path.length + 1));
  }
}

test("context.json", async () => {
  let passed = 0;
  const failed: string[] = [];
  for (const item of cases("context.json")) {
    const env = item.has("env") ? obj(item.get("env")) : new Map();
    const root = item.get("root");
    const got = await contextFiles(new Memory(strings(item.get("files"))), {
      root: typeof root === "string" ? root : null,
      cwd: str(item.get("cwd")),
      agentsDir: env.get("AGENTS_DIR") as string | undefined,
      agentsContext: env.get("AGENTS_CONTEXT") as string | undefined,
      separator: item.get("os") === "windows" ? ";" : ":",
      native: strings(item.get("native")),
      delivered: strings(item.get("delivered")),
    });
    const expect = obj(item.get("expect"));
    const shown: Record<string, readonly string[]> = { files: got.files, skipped: got.skipped, ignored: got.ignored, levels: got.levels };
    const wrong: string[] = [];
    for (const key of Object.keys(shown)) {
      const want = expect.has(key) ? arr(expect.get(key)) : key === "ignored" ? [] : undefined;
      if (want !== undefined && JSON.stringify(shown[key]) !== JSON.stringify(want)) {
        wrong.push(`${key} ${JSON.stringify(shown[key])}, expected ${JSON.stringify(want)}`);
      }
    }
    if (wrong.length === 0) passed += 1;
    else failed.push(`${str(item.get("id"))}: ${wrong.join("; ")}`);
  }
  console.error(`context.json: ${passed} passed, 0 skipped, ${failed.length} failed`);
  assert.deepEqual(failed, []);
});
