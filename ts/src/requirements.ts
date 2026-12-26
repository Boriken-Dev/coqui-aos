/**
 * The lines of a Python requirements file as pip reads them, and the grammar a line must match. Everything that looks
 * at a requirements file reads it through `requirementLines` and `splitOptions`, so no two answers about one file come
 * from two readings of it.
 */
import { AosError } from "./error.ts";
import { isWhiteSpace, trimBlank, trimBy } from "./text.ts";

/** The endings pip takes for an archive's, so that `tool.whl` and `tool==1+a.zip` are files. */
const ARCHIVES = [
  ".whl",
  ".zip",
  ".tar",
  ".tgz",
  ".tbz",
  ".txz",
  ".tlz",
  ".tar.gz",
  ".tar.bz2",
  ".tar.xz",
  ".tar.lz",
  ".tar.lzma",
];

// One token each, matched where the last one ended: no pattern here can backtrack over its input.
const BLANK = /[ \t]*/y;
const NAME = /[A-Za-z0-9][A-Za-z0-9._-]*/y;
const OPERATOR = /===|~=|==|!=|<=|>=|<|>/y;
const VERSION = /[A-Za-z0-9._*+!-]+/y;
const WORD = /[A-Za-z_][A-Za-z0-9_.]*/y;
// A marker's string holds any character but its own quotation mark, as pip's parser reads it.
const TEXT = /'[^']*'|"[^"]*"/y;
const HASH = /^[A-Za-z0-9]+:.+$/;
const LOCK_HASH = /^sha256:[0-9A-Fa-f]{64}$/;
// The only form of variable pip expands.
const VARIABLE = /\$\{[A-Z0-9_]+\}/;

/** One requirement: its name normalized as PEP 503 does, its version clauses, and its hashes as `algorithm:digest`. */
interface Requirement {
  readonly name: string;
  readonly clauses: ReadonlyArray<readonly [operator: string, version: string]>;
  readonly hashes: readonly string[];
}

/** The token of `text` at `at`, empty for none. */
function token(pattern: RegExp, text: string, at: number): string {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? "";
}

function skipBlank(text: string, at: number): number {
  return at + token(BLANK, text, at).length;
}

/** White space as Python's `str.isspace` has it. */
function isSpace(code: number): boolean {
  return isWhiteSpace(code) || (code >= 0x1c && code <= 0x1f);
}

/** The lines of `text`, ended where Python's `str.splitlines` ends them. */
function* splitLines(text: string): Generator<string> {
  let start = 0;
  for (const end of text.matchAll(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/g)) {
    yield text.slice(start, end.index);
    start = end.index + end[0].length;
  }
  if (start < text.length) yield text.slice(start);
}

function withoutComment(line: string): string {
  let at = line.indexOf("#");
  while (at > 0 && !isSpace(line.charCodeAt(at - 1))) at = line.indexOf("#", at + 1);
  return trimBy(at === -1 ? line : line.slice(0, at), isSpace);
}

/**
 * Each line pip acts on, with the number of the line it starts on.
 *
 * A line ends at every boundary `str.splitlines` knows. One that ends in a backslash continues in the next, unless it is
 * only a comment. A comment starts at a `#` that opens the line or follows white space. What is left is trimmed, and a
 * line with nothing left is dropped. A byte-order mark that opens the text is dropped first, as pip drops it.
 */
export function requirementLines(text: string): Array<[number: number, line: string]> {
  if (text.startsWith("\ufeff")) text = text.slice(1);
  const found: Array<[number, string]> = [];
  let held: string[] = [];
  let first = 0;
  let number = 0;
  const keep = (): void => {
    const line = withoutComment(held.join(""));
    if (line !== "") found.push([first, line]);
    held = [];
  };
  for (const line of splitLines(text)) {
    number += 1;
    const comment = trimBy(line, isSpace).startsWith("#");
    if (held.length === 0) first = number;
    if (line.endsWith("\\") && !comment) {
      held.push(line.slice(0, -1));
      continue;
    }
    // White space before a comment line keeps its `#` a comment once joined.
    held.push(comment ? ` ${line}` : line);
    keep();
  }
  if (held.length > 0) keep();
  return found;
}

/**
 * A line's requirement and its options, which start at the first `-` that opens the line or follows a space: pip looks
 * no further than that, not even for a quotation mark.
 */
function splitOptions(line: string): [requirement: string, options: string[]] {
  const at = line.startsWith("-") ? 0 : line.indexOf(" -") + 1;
  if (at === 0 && !line.startsWith("-")) return [line, []];
  return [
    trimBlank(line.slice(0, at)),
    line
      .slice(at)
      .split(/[ \t]/)
      .filter((option) => option !== ""),
  ];
}

function isHashOption(option: string): boolean {
  return option === "--hash" || option.startsWith("--hash=");
}

/** Whether pip finds a hash on the line, of any algorithm: one is enough for it to check every requirement of the file. */
export function carriesHash(line: string): boolean {
  return splitOptions(line)[1].some(isHashOption);
}

/** Where the package or extra name at `at` ends, or -1. */
function nameEnd(text: string, at: number): number {
  const name = token(NAME, text, at);
  return name === "" || "._-".includes(name.at(-1)!) ? -1 : at + name.length;
}

/** Where the bracketed extras whose `[` is at `at` end, or -1. `[]` is no extra. */
function extrasEnd(text: string, at: number): number {
  at = skipBlank(text, at + 1);
  if (text[at] === "]") return at + 1;
  for (;;) {
    const end = nameEnd(text, at);
    if (end === -1) return -1;
    at = skipBlank(text, end);
    if (text[at] === "]") return at + 1;
    if (text[at] !== ",") return -1;
    at = skipBlank(text, at + 1);
  }
}

/** The version clauses `text` is, none for no text, or `undefined` when it is something else. */
function clausesOf(text: string): Array<[string, string]> | undefined {
  const found: Array<[string, string]> = [];
  if (text === "") return found;
  for (let at = 0; ; at += 1) {
    at = skipBlank(text, at);
    const operator = token(OPERATOR, text, at);
    if (operator === "") return undefined;
    at = skipBlank(text, at + operator.length);
    const version = token(VERSION, text, at);
    if (version === "") return undefined;
    found.push([operator, version]);
    at = skipBlank(text, at + version.length);
    if (at === text.length) return found;
    if (text[at] !== ",") return undefined;
  }
}

/** The version clauses `text` is, bare or in parentheses as PEP 508 allows, or `undefined`. */
function versionsOf(text: string): Array<[string, string]> | undefined {
  if (!text.startsWith("(")) return clausesOf(text);
  if (!text.endsWith(")")) return undefined;
  return clausesOf(trimBlank(text.slice(1, -1)));
}

/** The `algorithm:digest` of each `--hash` option, written with `=` or a space, or why one is no hash. */
function hashesOf(options: readonly string[]): string[] | string {
  const found: string[] = [];
  for (let at = 0; at < options.length; at += 1) {
    const option = options[at]!;
    if (option === "--hash") {
      at += 1;
      if (at === options.length) return "a hash that is not an algorithm and a digest";
      found.push(options[at]!);
    } else if (option.startsWith("--hash=")) {
      found.push(option.slice("--hash=".length));
    } else {
      return "an option other than --hash";
    }
  }
  return found.every((hash) => HASH.test(hash)) ? found : "a hash that is not an algorithm and a digest";
}

/**
 * Whether `text` is an environment marker: comparisons joined by `and` and `or`, in parentheses or not. The names of the
 * variables are left to pip.
 */
function isMarker(text: string): boolean {
  let depth = 0;
  let wanted: "value" | "operator" | "other value" | "joint" = "value";
  let at = skipBlank(text, 0);
  while (at < text.length) {
    const word = token(WORD, text, at);
    let end = at + word.length;
    if (wanted === "value" && text[at] === "(") {
      depth += 1;
      end = at + 1;
    } else if (wanted === "value" || wanted === "other value") {
      const quoted = token(TEXT, text, at);
      if (quoted !== "") end = at + quoted.length;
      else if (["", "and", "or", "in", "not"].includes(word)) return false;
      wanted = wanted === "value" ? "operator" : "joint";
    } else if (wanted === "operator") {
      const operator = token(OPERATOR, text, at);
      if (operator !== "") {
        end = at + operator.length;
      } else if (word === "not") {
        end = skipBlank(text, end);
        if (token(WORD, text, end) !== "in") return false;
        end += 2;
      } else if (word !== "in") {
        return false;
      }
      wanted = "other value";
    } else if (text[at] === ")" && depth > 0) {
      depth -= 1;
      end = at + 1;
    } else if (word === "and" || word === "or") {
      wanted = "value";
    } else {
      return false;
    }
    at = skipBlank(text, end);
  }
  return wanted === "joint" && depth === 0;
}

/**
 * One of `requirementLines` as `name[extras] clauses ; marker` and its hashes, or why it is anything else, in words that
 * hold none of its text.
 */
function parseRequirement(line: string): Requirement | string {
  const shape = "not a name with its extras, versions and marker";
  const [text, options] = splitOptions(line);
  if (text === "") return "an option, and only requirements are read";
  const semicolon = text.indexOf(";");
  const wanted = trimBlank(semicolon === -1 ? text : text.slice(0, semicolon));
  // A marker's quoted string may hold `@` or `://`; before the marker they make a URL.
  if (wanted.includes("://") || wanted.includes("@")) return "a direct URL";
  const hashes = hashesOf(options);
  if (typeof hashes === "string") return hashes;
  if (VARIABLE.test(line)) return "a variable, which pip would expand";
  if (wanted.includes("/") || wanted.includes("\\") || wanted.startsWith(".")) return "a path";
  const end = nameEnd(wanted, 0);
  if (end === -1) return shape;
  let after = skipBlank(wanted, end);
  if (wanted[after] === "[") {
    after = extrasEnd(wanted, after);
    if (after === -1) return shape;
    after = skipBlank(wanted, after);
  }
  const clauses = versionsOf(wanted.slice(after));
  if (clauses === undefined || (semicolon !== -1 && !isMarker(text.slice(semicolon + 1)))) return shape;
  const name = wanted.slice(0, end);
  const file = (clauses.length === 0 ? name : wanted).toLowerCase();
  if (ARCHIVES.some((ending) => file.endsWith(ending))) {
    return "the name of an archive, which pip would install as a file";
  }
  return { name: name.replace(/[-_.]+/g, "-").toLowerCase(), clauses, hashes };
}

/**
 * The normalized name and version of each requirement whose first clause pins it, with `==` or `===`. A line that is no
 * requirement is left out: `checkRequirements` refuses its file.
 */
export function pinnedVersions(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, line] of requirementLines(text)) {
    const found = parseRequirement(line);
    if (typeof found === "string") continue;
    const [operator, version] = found.clauses[0] ?? ["", ""];
    if (operator === "==" || operator === "===") out.set(found.name, version);
  }
  return out;
}

/**
 * Refuses a requirements file before pip reads it, unless every line is a requirement (`name[extras] versions ; marker`,
 * with `--hash` options) or a comment.
 *
 * pip would otherwise follow `-r` and `-c`, change the index, expand a variable or install a URL, a path or an archive. In
 * a `locked` file each requirement also has exactly one version clause, an `==`, and at least one hash, and every hash is
 * `sha256:` and 64 hexadecimal digits.
 *
 * Throws `invalid-requirements` on the first line refused, with the reason as its subject and the line's number; the
 * line's text, which may hold a credential, is never quoted.
 */
export function checkRequirements(text: string, locked: boolean): void {
  const refused = (why: string, number: number): AosError => new AosError("invalid-requirements", why).onLine(number);
  for (const [number, line] of requirementLines(text)) {
    const found = parseRequirement(line);
    if (typeof found === "string") throw refused(found, number);
    if (locked && (found.clauses.length !== 1 || found.clauses[0]![0] !== "==")) {
      throw refused("a requirement not pinned with ==", number);
    }
    if (locked && found.hashes.length === 0) throw refused("a requirement without a hash", number);
    if (locked && !found.hashes.every((hash) => LOCK_HASH.test(hash))) {
      throw refused("a hash that is not sha256: and 64 hexadecimal digits", number);
    }
  }
}
