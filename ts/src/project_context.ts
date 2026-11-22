/**
 * A project's context files: `AGENTS.md` and its like in each directory from the project root to the working directory, and in each
 * directory's `.agents` one, in the order a later file overrides an earlier one.
 */
import type { FileSystem } from "./fs.ts";

const DEFAULT_DIRECTORIES = [".agents"];
const DEFAULT_PATTERNS = ["AGENTS.md", "AGENTS.*.md"];
const LOCAL = /^.+\.local\.[^.]+$/s;

/** What `contextFiles` finds. */
export interface ContextFiles {
  /** The files to feed, in order: a later file overrides an earlier one. */
  readonly files: readonly string[];
  /** The files of the walk that the harness loads itself, in the same order. */
  readonly skipped: readonly string[];
  /** The entries of `AGENTS_DIR` and `AGENTS_CONTEXT` that are not valid, as written. */
  readonly ignored: readonly string[];
  /** The levels this answer covers: the walk without the levels already delivered. */
  readonly levels: readonly string[];
}

/** What a session works on and what its harness already does. */
export interface ProjectContextQuery {
  /** The project root; none when the session has no project. */
  readonly root?: string | null;
  /** The working directory. */
  readonly cwd: string;
  /** The value of `AGENTS_DIR`; absent for an unset variable. */
  readonly agentsDir?: string | null | undefined;
  /** The value of `AGENTS_CONTEXT`; absent for an unset variable. */
  readonly agentsContext?: string | null | undefined;
  /** The separator of the two lists: `;` or `:`. The default is `:`. */
  readonly separator?: string;
  /** The paths, relative to a level's directory and written with `/`, that the harness loads itself. */
  readonly native?: readonly string[];
  /** The levels a session has already received. */
  readonly delivered?: readonly string[];
}

/**
 * The project's context files for a working directory, read through `fs`. Paths are absolute and written with `/`.
 *
 * The levels are the root and each directory below it down to the working directory; a working directory outside the root, or no
 * root, is one level. A level's files come as the specification's "Project context files" section orders them: the files that
 * are not local, place by place (the directory, then each `AGENTS_DIR` entry), then the local files. A link to a file is a
 * context file and a link to a directory is not.
 */
export async function contextFiles(fs: FileSystem, query: ProjectContextQuery): Promise<ContextFiles> {
  const separator = query.separator ?? ":";
  const [directories, badDirectories] = entries(query.agentsDir, separator, DEFAULT_DIRECTORIES, true);
  const [patterns, badPatterns] = entries(query.agentsContext, separator, DEFAULT_PATTERNS, false);
  const done = new Set((query.delivered ?? []).map(trimmed));
  const levels = walk(query.root ?? null, query.cwd, directories).filter((level) => !done.has(level));
  const native = new Set(query.native ?? []);
  const files: string[] = [];
  const skipped: string[] = [];
  for (const level of levels) {
    for (const local of [false, true]) {
      for (const directory of [null, ...directories]) {
        const place = directory === null ? level : `${level}/${directory}`;
        for (const name of await namesIn(fs, place, patterns, local)) {
          const path = `${place}/${name}`;
          if (!(await isContextFile(fs, path))) continue;
          const relative = directory === null ? name : `${directory}/${name}`;
          (native.has(relative) ? skipped : files).push(path);
        }
      }
    }
  }
  return { files, skipped, ignored: [...badDirectories, ...badPatterns], levels };
}

function trimmed(path: string): string {
  let end = path.length;
  while (end > 1 && (path[end - 1] === "/" || path[end - 1] === "\\")) end -= 1;
  return path.slice(0, end);
}

/** The valid entries of a list variable, once each, and the entries that are not valid. */
function entries(
  value: string | null | undefined,
  separator: string,
  fallback: readonly string[],
  directory: boolean,
): [string[], string[]] {
  const kept: string[] = [];
  const ignored: string[] = [];
  for (const entry of (value ?? "").split(separator)) {
    if (entry === "") continue;
    if (entry.includes("/") || entry.includes("\\") || (directory && (entry === "." || entry === ".."))) ignored.push(entry);
    else if (!kept.includes(entry)) kept.push(entry);
  }
  return [kept.length > 0 ? kept : [...fallback], ignored];
}

/** The levels of the walk, broadest first. */
function walk(root: string | null, cwd: string, directories: readonly string[]): string[] {
  const here = trimmed(cwd);
  const top = root === null ? null : trimmed(root);
  if (top === null || !(here === top || here.startsWith(`${top}/`))) return [here];
  const levels = [top];
  let at = top;
  for (const part of here.slice(top.length).split("/")) {
    if (part === "") continue;
    at = `${at}/${part}`;
    if (!directories.includes(part)) levels.push(at);
  }
  return levels;
}

/** The names in `place` that a pattern matches and whose locality is `local`: pattern by pattern, each in byte order, none twice. */
async function namesIn(fs: FileSystem, place: string, patterns: readonly string[], local: boolean): Promise<string[]> {
  let listed: Array<string | Uint8Array>;
  try {
    listed = await fs.list(place);
  } catch {
    return [];
  }
  const encoder = new TextEncoder();
  const names = listed
    .filter((name): name is string => typeof name === "string" && LOCAL.test(name) === local)
    .map((name) => ({ name, bytes: encoder.encode(name) }))
    .sort((a, b) => compareBytes(a.bytes, b.bytes))
    .map((item) => item.name);
  const found: string[] = [];
  for (const pattern of patterns) {
    for (const name of names) if (matches(pattern, name) && !found.includes(name)) found.push(name);
  }
  return found;
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let at = 0; at < a.length && at < b.length; at += 1) {
    if (a[at] !== b[at]) return (a[at] as number) - (b[at] as number);
  }
  return a.length - b.length;
}

async function isContextFile(fs: FileSystem, path: string): Promise<boolean> {
  let kind: string;
  try {
    kind = (await fs.metadata(path)).kind;
  } catch {
    return false;
  }
  if (kind === "file") return true;
  if (kind !== "symlink") return false;
  try {
    await fs.list(path);
    return false;
  } catch {
    return true;
  }
}

/** A name pattern: `*` is any run of characters, none included, and the rest is literal. */
function matches(pattern: string, name: string): boolean {
  const parts = pattern.split("*");
  const first = parts[0] as string;
  if (!name.startsWith(first)) return false;
  let rest = name.slice(first.length);
  if (parts.length === 1) return rest === "";
  for (const part of parts.slice(1, -1)) {
    const at = rest.indexOf(part);
    if (at < 0) return false;
    rest = rest.slice(at + part.length);
  }
  return rest.endsWith(parts[parts.length - 1] as string);
}
