# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Rust, feature `embeddings`: `HttpEmbedder` is built on coqui-syshttp (at 339418ed, with coqui-proxy 3fc56a4d and
  coqui-sslcontext 459c3b8a): it takes the operating system's proxy settings as well as the environment's, loopback
  always direct, and no certificate list is compiled in. `ureq` is no longer built with its `rustls` and
  `platform-verifier` features, so other code of a program that used `ureq` over TLS only because this crate turned
  them on enables them itself.

### Security

- **`check_requirements` (`checkRequirements`) accepts only what it can parse, in every language**: each line of a
  requirements file has to be `name[extras] versions ; marker` with `--hash` options, read from the lines pip itself
  reads. It looked for known bad shapes before, and let through a path, an archive's file name, a direct
  reference without spaces, a short option after a requirement (`x==1 -r more.txt`), a variable pip expands, two
  requirements on a line, and an option line that a comment hid: pip ends a line at a carriage return, a form feed and
  U+2028 too, and does not continue a comment that ends in a backslash. In a lock it also accepted a requirement with no
  hash, with an MD5 hash or with a hash of the wrong length.
  **Fewer files are accepted.** Besides those, a file is now refused for a version that ends as an archive does
  (`x==1+a.zip`, which pip installs as a file), a marker that does not parse, and in a lock anything but one `==`
  clause per requirement or a hash other than `sha256:` and 64 hexadecimal digits.
  What pip and PEP 508 accept is still read: versions in parentheses (`requests (>=2.0)`), empty extras (`foo[]`), any
  character in a marker's quoted string (an `@` there is no direct URL), `--hash` followed by a space, a hash of any
  algorithm outside a lock, a `coding:` comment naming any encoding (it is a comment; the file is read as UTF-8), and a
  byte-order mark that opens the file, which is dropped. Only `${NAME}`, the form pip expands, is a variable.
- Whether a requirements file is a lock (`dependencies_of`, `PartialLock`) and which versions the members of an
  environment pin (`environments`) are read from the same lines, so a requirement hidden from the check is not hidden
  from them either.
- `digest_entries` (`digestEntries`) refuses, as `invalid-name`, an entry of any kind whose path leaves the root: a `..`,
  `.` or empty part, or a drive, with `/` or `\` between parts. It skipped a directory such as `../evil/`, and a file
  under an excluded name such as `.git/../../evil`, so an archive holding one was given a digest.

### Fixed

- Rust: a JSON document that is only `{}` or `[]` is read; it was refused as ending early, so an env script that printed `{}`
  failed.
- Python and Rust refuse an `env` entry whose `path` leaves the overlay (`../x`, an absolute path) as
  `invalid-reference`, as TypeScript and Dart do, also for a manifest that was not validated first. They gave the
  path.
- TypeScript: printing an `Environment` (`console.log`, `util.inspect`) no longer shows its values, secrets included.
- TypeScript: printing a `Facts`, or writing it as JSON, shows its `os`, `root`, `identity` and `pinned` alone.
- `validate` in TypeScript and Dart checks a harness's `delegate` hint, as Rust and Python do.

### Added

- `server_environment` (`serverEnvironment` in TypeScript and Dart): the environment one stdio MCP server starts with. It
  takes the session's finished environment (`composed_environment`), the server's overlay's manifest and facts, and
  the server's name, and gives a `ServerEnvironment`: `env`, the `names` the server's own `env_passthrough` and `env`
  set (for a consumer that hands them to an agent), the references `ungranted`, and the `non_defaults`. An entry's
  text never reads a secret, a variable passed through or another entry of the same server. It reads nothing of the
  process's own environment. The vectors gain `servers.json`.
- A project's context files, from specification revision af1fa7d, in every language (`context_files`, `contextFiles`):
  `AGENTS.md` and `AGENTS.*.md` in each directory from the project root to the working directory and in its `.agents`
  directory, named by `AGENTS_CONTEXT` and `AGENTS_DIR` (lists in the platform's separator, an invalid entry reported),
  the local files last, the paths a harness loads itself left out and, for a change of directory, only the levels not
  yet received. The vectors move to that revision (`context.json`). Rust adds `ProjectContext`, `ContextFiles` and
  `context_files` and the runner's new file.
- Rust: `composed_environment_running` runs each overlay's env scripts where the order of application puts them (after that
  overlay's `env_files`, `env` and `paths`), through a callback that starts the process and returns its standard output or
  why it gave none (`ScriptFailure`). It reads the output as the specification defines, applies it unsubstituted over
  the stack, reports `env-sensitive`, and for any failure applies nothing and reports it in
  `ComposedEnvironment::script_reports`. `composed_environment` still runs none.
- The vectors move to specification revision 29b60b8, which adds the session variables (`AGENTS_HOST`, `AGENTS_HARNESS`,
  `AGENTS_VENDOR`, `AGENT`, `AGENTS_MODEL`, `AGENTS_PROJECT_ROOT` and the account's three) as the base environment a
  consumer provides. They are not reserved: an overlay may set one like any variable, and every language already accepts
  it. The new cases cover `env`, an env file, an env script and a hook's output.
- A harness's `delegate` hint, from specification revision 6349e502 (`default`, `sources`, `max_running`): `validate`
  checks it in Rust and Python (a float `max_running` is `integer-required`), and Rust reads it with
  `harness_delegate_of` and `DelegateHint`. The vectors move to that revision.
- Knowledge served through MCP, from specification revision ab00884, in every language: the knowledge set, argument
  checks, `kb_list`, `kb_read` with its line rules and the written-out text, a file's format named on the first line
  of a markdown file with `name=value` options (expanded `${NAME}` and `@path` includes by default, as written,
  standard `envsubst` and Mustache, or passed through with its context), templates rendered per call from the
  caller's facts (`kb_read`, `kbRead`), the result envelopes, the `[knowledge] serve` hint (`knowledge_plan`) and the
  checks on a search answer; the validator reads the `[knowledge]` table. In Rust the engines are `tplx-rs`, the
  handlers are transport-agnostic (`KnowledgeSession`, `kb_read`, `kb_list`, `SearchBackend`), and the `index` and
  `embeddings` features add an on-disk index of the served text (passages, BM25, cosine over an embeddings endpoint,
  generations swapped in atomically) and `IndexSearch`. In Python the engines are `tplx` (the optional `templates`
  extra); in TypeScript and Dart, a stock Mustache package and a small envsubst.
- Options and templating, from specification revision 9692b20, in every language: `validate` checks an
  overlay's `options` (`option-default-type`, `option-sensitive-default`); `template_values`, `template`,
  `context_text` and `skill_text` (`templateValues`, `template`, `contextText`, `skillText` in Dart and
  TypeScript) replace `${NAME}` for the five `AOS_` names and the non-sensitive options in the context a
  consumer assembles and in a bundled skill's body, with `TemplateFacts` the consumer's values and the new
  error class `invalid-option`. The Rust vector runner runs `templating.json`.
- The four things a host that wraps the readers worked around, in every language where they apply:
  - Rust: `coqui_aos::vectors::Runner`, behind a `test-support` feature, runs every conformance vector
    file against the crate, so a host's tests no longer copy the runner; and `NonDefaultSetting::new`
    lets a host report non-default settings of its own beside `effective`'s; a host's own id
    (`read-only-not-enforced`) is `NonDefaultSetting::host` and `NonDefaultId::Host`, `NonDefaultSetting.host`
    in Python, any `NonDefaultSetting.id` string in Dart, `hostSetting` in TypeScript.
  - A setup record is `{"digest": ..., "phase": ...}` as data: `Serialize` and `Deserialize` for
    `SetupRecord` and `Phase` behind a Rust `serde` feature, and `Phase::named`; `SetupRecord.to_dict`
    and `from_dict` in Python (which already had `Phase.named`); `toJson` and `fromJson` in Dart
    (`phaseWords.named` reads a phase); `setupRecordToJson` and `setupRecordFromJson` in TypeScript
    (`phase.named` reads a phase).
  - `hooks_declared(manifest, tree)` (`hooksDeclared` in Dart and TypeScript): whether an overlay
    declares a hook on any OS with any interpreter, for a consumer that runs none.
  - A refusal for a limit names the setting that was passed: `Error::setting` (Rust), `Error.setting`
    (Python), `AosError.setting` (Dart, TypeScript), the key as a configuration writes it, such as
    `tree_files`. The message and `subject` are unchanged.

### Changed

- The vectors move to specification revision `e640d98`: `requirements.json`, `servers.json`, `archive.json`,
  `harness.json` and `commands.json` are new, and `reading.json` and `validation.json` have more cases. Every
  language runs them, and counts as skipped, with the reason, the 19 that ask for what the library has no function
  for: the two names an archive's format holds (2), a harness's hints together (6) and the commands overlays expose
  (11). In Rust those are in `vectors::Report::skipped`.
- **Breaking: the non-default setting `insecure-transport` is `plain-transport`**, from specification revision
  `e07a1b7`, in every language and in the vectors (`NonDefaultId::PlainTransport` in Rust, `PLAIN_TRANSPORT` in
  Python). It is reported for an MCP server reached over plain `http` on a host other than loopback and for a skill
  fetched over plain `http` or `git://`; the id names that fact. The old word is not read.
- **Breaking: hooks run like a harness's own**, from specification revision `ea41520`, in every language.
  A `pre-tool` hook may print `decision = "allow"`, with an `input` object that replaces the call's: hooks
  combine to the tightest (a deny beats an ask, an ask beats an allow), a later hook is given the
  rewritten input, and only a combined allow applies a rewrite (an ask reports it `hook-not-applied`
  `input`). The failure cause `grant` is gone and any other decision is an `output` failure. A
  hook's environment is the session's: every overlay's declarations stacked in composition order, the top
  layer winning, every `pre-env` output and what earlier hooks of the event set (`earlier`); a `pre-env`
  hook sees the root and state variables and the `pre-env` output before it. `Decision::Allow`,
  `HookOutput::input`, `FiredEvent::seen` and `input`, `fire_event_for_call` (Rust) and a `tool_input` argument
  (Python, `toolInput` in Dart and TypeScript) carry the rewrite; `hook_environment` takes `earlier`, and
  `process_environment` (`processEnvironment`) gives an overlay's setup, server, command or env script the
  environment it runs with. The environments' write log and replay are gone.
- **Breaking: on a call of kind `other`, only a hook that names `other` or has no `match` may allow it**, from
  specification revision `c2f6d88`, in every language. A hook scoped to other kinds still runs there and its
  deny and ask still count, but its allow and any `input` do not, and are reported `hook-not-applied`
  `allow`. `HookRun` gains `select` (its entry's `match`; none for every call), and `fire_event_for_call`
  (Rust) takes a `tool_kind` argument (`tool_kind` in Python, `toolKind` in Dart and TypeScript).
- The vectors are those of specification commit `d11c60b`, and the four implementations pass them:
  the bound on the context a hook adds counts UTF-8 bytes together with what the session holds, a
  part past it is not added (whole, never cut) and is reported `hook-not-applied`, and a later part
  that fits still is; the hooks of an event run in composition order, then the user's, then the
  project's; a hook gets its own overlay's environment (its own declarations and `pre-env` output,
  every overlay's root variable, `AOS_OVERLAY_*` and `AOS_HOOK_EVENT`), a `pre-env` hook the base and
  the root and state variables, and a user's or a project's hook the base and `AOS_HOOK_EVENT`; an
  overlay whose digest is not the one allowed for its hooks runs no env script, declared or default,
  is otherwise applied, and is reported `env-script-not-allowed`. Additive in every language:
  `fire_event_after` (Rust) and an optional `context_used` (Python, Dart, TypeScript); `hook_order` and
  `hook_environment`; `Facts` fields `gate_env_scripts`, `digest` and `allowed`; and `Effective.reports`.

- guatiao is pinned at `11500898`, so the coqui family builds against one revision.
- The three implementations agree on behaviours their reviews settled, and the vectors now hold all
  three to them (specification commit `268fbe4`): a fetched skill lists the files its pin covers
  (`files`) and an entry under an excluded name is no refusal; a refusal's subject has its control,
  format and separator characters escaped and is cut to 256 characters, and holds no parser or
  operating system text; a source's IPv4 host is read as a URL parser reads it (`127.1`,
  `2130706433`, `0x7f.0.0.1`, `10.1`) and `100.64.0.0/10` is private; applying refuses a variable
  name that is no name and a path that leaves the overlay as `invalid-reference`, naming it
  (Python raised `schema` with a pointer, and TypeScript quoted no name). Rust also bounds
  substitution by `substitution_steps` throughout and reads duplicates, brackets and environments in
  linear time.

### Fixed

- TypeScript reads a JSON document that is one empty object or list (`#!json` then `{}`); it refused
  it as ending early.

### Added

- The `coqui_aos` Dart package (`dart/`): the same reader in pure Dart 3.9 and later for the VM and
  the web, with `yaml` (parser events, so a tag, anchor or alias is refused before it is expanded)
  and `crypto` as its only dependencies; TOML and JSON are read by the package. lowerCamelCase
  functions, closed sets as plain strings with a `Words` constant, integers as `BigInt` (a Dart
  `int` and `double` are one number on the web), `AosError` carrying `errorClass`, `subject`,
  `line` and `column`, a `Settings` holding every limit with `nonDefaults()`, a `FileSystem`
  interface with `IoFileSystem` in `package:coqui_aos/io.dart`, and `SkillSource` for fetching. It
  passes every case of `vectors/` on the VM and in Chrome, none skipped.

- The `coqui-aos` Python package (`python/`, import `coqui_aos`): the same reader in pure Python 3.9
  and later, with `ruamel.yaml` (and `tomli` below 3.11) as its only dependencies. Snake-case
  functions, `str` enums for the closed sets, `Error` carrying `class_`, `subject`, `line` and
  `column`, a `Settings` dataclass holding every limit with `non_defaults()`, a `FileSystem`
  protocol with `PathFS` over `pathlib` as the default, and `SkillSource` for fetching. It passes
  every case of `vectors/`, none skipped.
- The `coqui-aos` Rust crate (`rust/`): the Agent Overlay Specification's reader. It reads
  `overlay.cfg`, `OVERLAY.md` (its front matter is split on bytes, then read as restricted YAML or
  the format a format line names) and env files in TOML, JSON and YAML; validates a manifest;
  parses overlay names and source strings; computes tree digests; resolves `requires` and the
  composition order; and builds the environment, setup phases and package environments an overlay
  declares. Every refusal is an `Error` whose `class` is the class the specification's vectors
  name.
- `FileSystem`, the trait the reader reads directories through (what a path is without following a
  link, the first bytes of a file, the names in a directory), with `StdFs` behind the default `fs`
  feature. The core does no I/O of its own and builds for `wasm32-unknown-unknown` with
  `--no-default-features`.
- `Settings`: every limit the reader applies (manifest size and depth, files, directories, depth
  and bytes of a tree, a context body, substitution size, depth and steps), each with a default
  and no floor, described once by guatiao's derives. `Settings::non_defaults` lists those that
  differ from the default.
- `read_catalog`, `read_catalog_document`, `list_catalogs`, `Listing::choose` and `read_icon`:
  catalogs in both forms with sources made absolute against where they came from, a store's listing
  by label, and an icon's format and size from its header.
- `resolve_skills`, `read_fetched_skill`, `SkillSource` and `fetch_planned`: where each skill of the
  active overlays comes from, which to fetch, and the check of what was fetched against its pin.
  Fetching is the caller's; the core holds no network.
- `hooks_of`, `hook_plan`, `hook_matches`, `hook_payload`, `read_hook_output`, `hook_result` and
  `fire_event`: the hooks an overlay has, whether they are on, what each event's hook is told, and
  what of its output applies. Running a hook is the caller's. `OverlayTree` can be read from a
  `FileSystem` with `read_tree`.
- `Error::class` is `Class` and `Issue::code` is `IssueCode`; runtimes, setup steps, manifest files,
  formats and non-default settings are enums, each with `as_str` and `named`.
- The specification's conformance vectors, copied byte for byte into `vectors/` from
  agent-overlay-spec `65df79ec`, with `vectors/AOS-SOURCE.json` naming the commit and each file's
  digest. The crate passes every case of every file: `reading`, `front_matter`, `validation`,
  `names`, `source`, `digest`, `compose`, `effective`, `catalog`, `skills` and `hooks`.

