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
    const encoding = 'a comment that declares an encoding other than UTF-8';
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
      ('# coding: utf-7\nx==1\n', false, encoding, 1),
      ('\n# vim: set fileencoding=latin-1 :\n', false, encoding, 2),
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
    ]) {
      _refusal(text, false);
    }
    expect(watch.elapsed, lessThan(const Duration(seconds: 10)));
  });
}
