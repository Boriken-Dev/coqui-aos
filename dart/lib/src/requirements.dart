/// The lines of a Python requirements file as pip reads them, and the grammar a line must match.
/// Everything that looks at a requirements file reads it through [requirementLines] and
/// [_splitOptions], so no two answers about one file come from two readings of it.
library;

import 'error.dart';
import 'names.dart';
import 'text.dart';

/// The endings pip takes for an archive's, so that `tool.whl` and `tool==1+a.zip` are files.
const List<String> _archives = [
  '.whl',
  '.zip',
  '.tar',
  '.tgz',
  '.tbz',
  '.txz',
  '.tlz',
  '.tar.gz',
  '.tar.bz2',
  '.tar.xz',
  '.tar.lz',
  '.tar.lzma',
];

// One token each, matched where the last one ended: no pattern here can backtrack over its input.
final RegExp _blank = RegExp(r'[ \t]*');
final RegExp _name = RegExp(r'[A-Za-z0-9][A-Za-z0-9._-]*');
final RegExp _operator = RegExp(r'===|~=|==|!=|<=|>=|<|>');
final RegExp _version = RegExp(r'[A-Za-z0-9._*+!-]+');
final RegExp _word = RegExp(r'[A-Za-z_][A-Za-z0-9_.]*');
final RegExp _text = RegExp(
  '\'[A-Za-z0-9_ ."()<>=!~,+*-]*\''
  '|"[A-Za-z0-9_ .\'()<>=!~,+*-]*"',
);
final RegExp _hash = RegExp(r'^--hash=sha256:[0-9A-Fa-f]{64}$');
final RegExp _encoding = RegExp(r'coding[:=][ \t\r\f\v]*([A-Za-z0-9_.-]+)');
final RegExp _utf8 = RegExp(r'^utf-?8$', caseSensitive: false);
final RegExp _lineEnd = RegExp('\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]');
final RegExp _blanks = RegExp(r'[ \t]');
final RegExp _separators = RegExp(r'[-_.]+');

/// One requirement of a file: its name normalized as PEP 503 does, its version clauses, and how
/// many SHA-256 hashes it carries.
typedef _Requirement = ({
  String name,
  List<(String operator, String version)> clauses,
  int hashes,
});

/// Why a line is no requirement, in words that hold none of its text.
class _Refusal implements Exception {
  const _Refusal(this.why);

  final String why;
}

/// The token of [text] at [at], empty for none.
String _token(RegExp pattern, String text, int at) =>
    pattern.matchAsPrefix(text, at)?[0] ?? '';

int _skipBlank(String text, int at) => at + _token(_blank, text, at).length;

/// Whether [text] has [char] at [at].
bool _has(String text, int at, String char) =>
    at < text.length && text[at] == char;

/// White space as Python's `str.isspace` has it.
bool _isSpace(int code) => isWhiteSpace(code) || (code >= 0x1c && code <= 0x1f);

/// The lines of [text], ended where Python's `str.splitlines` ends them.
Iterable<String> _splitLines(String text) sync* {
  var start = 0;
  for (final end in _lineEnd.allMatches(text)) {
    yield text.substring(start, end.start);
    start = end.end;
  }
  if (start < text.length) yield text.substring(start);
}

String _withoutComment(String line) {
  var at = line.indexOf('#');
  while (at > 0 && !_isSpace(line.codeUnitAt(at - 1))) {
    at = line.indexOf('#', at + 1);
  }
  return trimBy(at == -1 ? line : line.substring(0, at), _isSpace);
}

/// Each line pip acts on, with the number of the line it starts on.
///
/// A line ends at every boundary `str.splitlines` knows. One that ends in a backslash continues
/// in the next, unless it is only a comment. A comment starts at a `#` that opens the line or
/// follows white space. What is left is trimmed, and a line with nothing left is dropped.
List<(int number, String line)> requirementLines(String text) {
  final found = <(int, String)>[];
  var held = <String>[];
  var first = 0;
  var number = 0;
  void keep() {
    final line = _withoutComment(held.join());
    if (line != '') found.add((first, line));
    held = [];
  }

  for (final line in _splitLines(text)) {
    number += 1;
    final comment = trimBy(line, _isSpace).startsWith('#');
    if (held.isEmpty) first = number;
    if (line.endsWith('\\') && !comment) {
      held.add(line.substring(0, line.length - 1));
      continue;
    }
    // White space before a comment line keeps its `#` a comment once joined.
    held.add(comment ? ' $line' : line);
    keep();
  }
  if (held.isNotEmpty) keep();
  return found;
}

/// A line's requirement and its options, which start at the first `-` that opens the line or
/// follows a space: pip looks no further than that, not even for a quotation mark.
(String, List<String>) _splitOptions(String line) {
  final opens = line.startsWith('-');
  final at = opens ? 0 : line.indexOf(' -') + 1;
  if (at == 0 && !opens) return (line, const []);
  return (
    trimBlank(line.substring(0, at)),
    [
      for (final option in line.substring(at).split(_blanks))
        if (option != '') option,
    ],
  );
}

bool _isHashOption(String option) =>
    option == '--hash' || option.startsWith('--hash=');

/// Whether pip finds a hash on the line, of any algorithm: one is enough for it to check every
/// requirement of the file.
bool carriesHash(String line) => _splitOptions(line).$2.any(_isHashOption);

/// Where the package or extra name at [at] ends, or -1.
int _nameEnd(String text, int at) {
  final name = _token(_name, text, at);
  return name == '' || '._-'.contains(name[name.length - 1])
      ? -1
      : at + name.length;
}

/// Where the bracketed extras whose `[` is at [at] end, or -1.
int _extrasEnd(String text, int at) {
  for (;;) {
    final end = _nameEnd(text, _skipBlank(text, at + 1));
    if (end == -1) return -1;
    at = _skipBlank(text, end);
    if (_has(text, at, ']')) return at + 1;
    if (!_has(text, at, ',')) return -1;
  }
}

/// The version clauses [text] is, none for no text, or null when it is something else.
List<(String, String)>? _clausesOf(String text) {
  final found = <(String, String)>[];
  if (text == '') return found;
  for (var at = 0; ; at += 1) {
    at = _skipBlank(text, at);
    final operator = _token(_operator, text, at);
    if (operator == '') return null;
    at = _skipBlank(text, at + operator.length);
    final version = _token(_version, text, at);
    if (version == '') return null;
    found.add((operator, version));
    at = _skipBlank(text, at + version.length);
    if (at == text.length) return found;
    if (text[at] != ',') return null;
  }
}

enum _Wanted { value, operator, otherValue, joint }

/// Whether [text] is an environment marker: comparisons joined by `and` and `or`, in parentheses
/// or not. The names of the variables are left to pip.
bool _isMarker(String text) {
  var depth = 0;
  var wanted = _Wanted.value;
  var at = _skipBlank(text, 0);
  while (at < text.length) {
    final word = _token(_word, text, at);
    var end = at + word.length;
    switch (wanted) {
      case _Wanted.value when text[at] == '(':
        depth += 1;
        end = at + 1;
      case _Wanted.value || _Wanted.otherValue:
        final quoted = _token(_text, text, at);
        if (quoted != '') {
          end = at + quoted.length;
        } else if (const ['', 'and', 'or', 'in', 'not'].contains(word)) {
          return false;
        }
        wanted = wanted == _Wanted.value ? _Wanted.operator : _Wanted.joint;
      case _Wanted.operator:
        final operator = _token(_operator, text, at);
        if (operator != '') {
          end = at + operator.length;
        } else if (word == 'not') {
          end = _skipBlank(text, end);
          if (_token(_word, text, end) != 'in') return false;
          end += 2;
        } else if (word != 'in') {
          return false;
        }
        wanted = _Wanted.otherValue;
      case _Wanted.joint:
        if (text[at] == ')' && depth > 0) {
          depth -= 1;
          end = at + 1;
        } else if (word == 'and' || word == 'or') {
          wanted = _Wanted.value;
        } else {
          return false;
        }
    }
    at = _skipBlank(text, end);
  }
  return wanted == _Wanted.joint && depth == 0;
}

/// One of [requirementLines] as `name[extras] clauses ; marker` and its hashes. Throws [_Refusal]
/// for a line that is anything else.
_Requirement _parseRequirement(String line) {
  const shape = _Refusal('not a name with its extras, versions and marker');
  final (text, options) = _splitOptions(line);
  if (text == '') {
    throw const _Refusal('an option, and only requirements are read');
  }
  if (text.contains('://') || text.contains('@')) {
    throw const _Refusal('a direct URL');
  }
  for (final option in options) {
    if (!_isHashOption(option)) {
      throw const _Refusal('an option other than --hash');
    }
    if (!_hash.hasMatch(option)) {
      throw const _Refusal(
        'a hash that is not sha256: and 64 hexadecimal digits',
      );
    }
  }
  if (text.contains(r'$')) {
    throw const _Refusal('a variable, which pip would expand');
  }
  final semicolon = text.indexOf(';');
  final wanted = trimBlank(
    semicolon == -1 ? text : text.substring(0, semicolon),
  );
  if (wanted.contains('/') || wanted.contains('\\') || wanted.startsWith('.')) {
    throw const _Refusal('a path');
  }
  final end = _nameEnd(wanted, 0);
  if (end == -1) throw shape;
  var after = _skipBlank(wanted, end);
  if (_has(wanted, after, '[')) {
    after = _extrasEnd(wanted, after);
    if (after == -1) throw shape;
    after = _skipBlank(wanted, after);
  }
  final clauses = _clausesOf(wanted.substring(after));
  if (clauses == null ||
      (semicolon != -1 && !_isMarker(text.substring(semicolon + 1)))) {
    throw shape;
  }
  final name = wanted.substring(0, end);
  final file = asciiLower(clauses.isEmpty ? name : wanted);
  if (_archives.any(file.endsWith)) {
    throw const _Refusal(
      'the name of an archive, which pip would install as a file',
    );
  }
  return (
    name: asciiLower(name.replaceAll(_separators, '-')),
    clauses: clauses,
    hashes: options.length,
  );
}

/// The normalized name and version of each requirement whose first clause pins it, with `==` or
/// `===`. A line that is no requirement is left out: [checkRequirements] refuses its file.
Map<String, String> pinnedVersions(String text) {
  final out = <String, String>{};
  for (final (_, line) in requirementLines(text)) {
    final _Requirement found;
    try {
      found = _parseRequirement(line);
    } on _Refusal {
      continue;
    }
    if (found.clauses.isEmpty) continue;
    final (operator, version) = found.clauses.first;
    if (operator == '==' || operator == '===') out[found.name] = version;
  }
  return out;
}

/// Refuses a requirements file before pip reads it, unless every line is a requirement
/// (`name[extras] versions ; marker`, with `--hash=sha256:` options) or a comment.
///
/// pip would otherwise follow `-r` and `-c`, change the index, expand a variable or install a
/// URL, a path or an archive. In a [locked] file each requirement also has exactly one version
/// clause, an `==`, and at least one hash. A comment in the first two lines that declares an
/// encoding other than UTF-8 is refused too, since pip would then read other lines than these.
///
/// Throws `invalid-requirements` on the first line refused, with the reason as its subject and
/// the line's number; the line's text, which may hold a credential, is never quoted.
void checkRequirements(String text, bool locked) {
  AosError refused(String why, int number) =>
      AosError('invalid-requirements', why).onLine(number);
  var start = 0;
  for (var number = 1; number <= 2; number += 1) {
    final at = text.indexOf('\n', start);
    final line = text.substring(start, at == -1 ? text.length : at);
    final declared = line.startsWith('#') ? _encoding.firstMatch(line) : null;
    if (declared != null && !_utf8.hasMatch(declared[1]!)) {
      throw refused(
        'a comment that declares an encoding other than UTF-8',
        number,
      );
    }
    if (at == -1) break;
    start = at + 1;
  }
  for (final (number, line) in requirementLines(text)) {
    final _Requirement found;
    try {
      found = _parseRequirement(line);
    } on _Refusal catch (refusal) {
      throw refused(refusal.why, number);
    }
    if (locked &&
        (found.clauses.length != 1 || found.clauses.first.$1 != '==')) {
      throw refused('a requirement not pinned with ==', number);
    }
    if (locked && found.hashes == 0) {
      throw refused('a requirement without a hash', number);
    }
  }
}
