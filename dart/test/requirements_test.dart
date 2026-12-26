import 'package:coqui_aos/coqui_aos.dart';
import 'package:test/test.dart';

import 'support/support.dart';

const _file = 'lib/python/requirements.txt';
final _hash = ' --hash=sha256:${'0a' * 32}';

AosError? _refusal(String text, bool locked) {
  try {
    checkRequirements(text, locked);
    return null;
  } on AosError catch (error) {
    return error;
  }
}

OverlayTree _tree(String text) => OverlayTree.fromTexts([(_file, text)]);

void main() {
  runFile('requirements.json', (item) {
    final error = _refusal(str(item['text']), item['locked'] == true);
    final expected = obj(item['expect'])['error'];
    if (error?.errorClass != expected) {
      throw StateError('${error ?? 'accepted'}, expected $expected');
    }
  });

  test('a refused line is named by its reason and number', () {
    const shape = 'not a name with its extras, versions and marker';
    const digest = 'a hash that is not an algorithm and a digest';
    const sha256 = 'a hash that is not sha256: and 64 hexadecimal digits';
    const unpinned = 'a requirement not pinned with ==';
    const option = 'an option other than --hash';
    for (final (text, locked, why, line) in [
      ('-r x.txt\n', false, 'an option, and only requirements are read', 1),
      ('pkg==1 --index-url=https://u:p@host\n', false, option, 1),
      ('pkg; python_version < "3 -r x"\n', false, option, 1),
      (
        'pkg==1+a.zip\n',
        false,
        'the name of an archive, which pip would install as a file',
        1,
      ),
      ('pkg; python_version\n', false, shape, 1),
      ("pkg; (python_version < '4'\n", false, shape, 1),
      ('pkg==1\t${_hash.trim()}\n', false, shape, 1),
      ('pkg===1$_hash\n', true, unpinned, 1),
      ('pkg==1,<2$_hash\n', true, unpinned, 1),
      ('pkg==1\n', true, 'a requirement without a hash', 1),
      ('a==1 \\\n$_hash\n\nb==1 \\\n -r x\n', false, option, 4),
      ('pkg==1 --hash\n', false, digest, 1),
      ('pkg==1 --hash -r\n', false, digest, 1),
      ('pkg==1 --hash=sha256\n', false, digest, 1),
      ('pkg==1 --hash=md5:${'ab' * 16}\n', true, sha256, 1),
      ('pkg==1$_hash --hash=sha256:abcd\n', true, sha256, 1),
      ('pkg (>=1\n', false, shape, 1),
      ('pkg >=1)\n', false, shape, 1),
      ('pkg[a,]\n', false, shape, 1),
      (
        "pkg; os_name == '\${HOME}'\n",
        false,
        'a variable, which pip would expand',
        1,
      ),
      ("pkg; os_name == 'x' @ https://example.com/x.whl\n", false, shape, 1),
      (
        '\ufeff-r more.txt\n',
        false,
        'an option, and only requirements are read',
        1,
      ),
    ]) {
      final error = _refusal(text, locked);
      expect(error?.errorClass, 'invalid-requirements', reason: text);
      expect((error?.subject, error?.line), (why, line), reason: text);
      expect('$error', isNot(contains('u:p')));
    }
    const marker = "a; 'x' not in os_name and (b == \"-c\" or c ~= '1')\n";
    expect(_refusal(marker, false), isNull);
    const declared = '# -*- coding: UTF-8 -*-\na\n# coding: latin-1\n';
    expect(_refusal(declared, false), isNull);
  });

  test('versions in parentheses pass', () {
    const text =
        "requests (>=2.0)\nrich[dev](>=13, <14) ; python_version >= '3.9'\nx ()\n";
    expect(_refusal(text, false), isNull);
    expect(_refusal('requests (==2.0)$_hash\n', true), isNull);
  });

  test('a comment naming any encoding is a comment', () {
    for (final encoding in ['ascii', 'utf_8', 'latin-1', 'utf-7']) {
      expect(_refusal('# coding: $encoding\nx==1\n', false), isNull);
      final shebang = '#!/bin/true\n# -*- coding: $encoding -*-\nx==1\n';
      expect(_refusal(shebang, false), isNull);
    }
  });

  test('a hash after a space, and any algorithm outside a lock, pass', () {
    final spaced = 'a==1 --hash sha256:${'0a' * 32}\n';
    expect(_refusal(spaced, false), isNull);
    expect(_refusal(spaced, true), isNull);
    final other = 'a==1 --hash=sha512:${'ab' * 64} --hash=md5:abcd\n';
    expect(_refusal(other, false), isNull);
    expect(_refusal('a==1 --hash=sha256:abcd\n', false), isNull);
  });

  test('empty extras pass', () {
    expect(_refusal('foo[]\nbar[ ]>=1\n', false), isNull);
  });

  test('a marker string holds any character', () {
    for (final text in [
      "a; platform_version == '/:;#@?[]{}\$%^&|`~=+<>! x'\n",
      'a; platform_release == "x@https://y"\n',
      'a; os_name == "it\'s" and \'say "hi"\' in platform_version\n',
    ]) {
      expect(_refusal(text, false), isNull, reason: text);
    }
  });

  test('a leading byte-order mark is dropped', () {
    expect(_refusal('\ufeffrequests==2.32.3\n', false), isNull);
    expect(_refusal('\ufeff# tools\nrequests\n', false), isNull);
  });

  test('a hidden requirement counts for the lock and for the pins', () {
    // The comment ends at its own line, so `b` is a requirement, and one without a hash.
    expect(
      () => dependenciesOf({}, _tree('a==1$_hash\n# note \\\nb==2\n'), 'linux'),
      throwsA(isA<PartialLock>()),
    );
    final got = environments(
      {'one': {}, 'two': {}},
      ['one', 'two'],
      {'one': _tree('# note \\\nb==2\n'), 'two': _tree('a # note\rB==3\n')},
      'linux',
      [],
    );
    expect(got.blocked, ['one', 'two']);
  });

  test('a hostile file is read in linear time', () {
    const many = 100000;
    final watch = Stopwatch()..start();
    for (final text in [
      'a${' ' * many}b',
      'a${'#' * many}',
      'a -' * many,
      'a; \'${'\'"' * many}',
      'a; ${'(' * many}',
      'a[${'b,' * many}',
      'a${'==1,' * many}',
      '#${'coding:' * many}',
      'a\\\n' * many,
      'a (${'>=1,' * many}',
      'a${' --hash' * many}',
      'a; \'${'@' * many}',
    ]) {
      _refusal(text, false);
    }
    expect(watch.elapsed, lessThan(const Duration(seconds: 10)));
  });
}
