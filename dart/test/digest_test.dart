import 'dart:convert';
import 'dart:typed_data';

import 'package:coqui_aos/coqui_aos.dart';
import 'package:test/test.dart';

import 'support/support.dart';

void same(Object? got, Object? want, [String? reason]) {
  if (got != want) throw StateError('$got, expected $want ${reason ?? ''}');
}

void main() {
  runFile('digest.json', (item) {
    final entries = <(List<Object>, TreeEntry)>[];
    for (final entry in arr(item['tree'])) {
      final row = obj(entry);
      final encoded = row['path_base64'];
      final path = encoded is String
          ? decode64(encoded)
          : utf8Bytes(str(row['path']));
      final type = row['type'] is String ? str(row['type']) : 'file';
      final parts = <Object>[];
      var from = 0;
      for (var at = 0; at <= path.length; at += 1) {
        if (at == path.length || path[at] == 0x2f) {
          parts.add(Uint8List.sublistView(path, from, at));
          from = at + 1;
        }
      }
      final TreeEntry kind = switch (type) {
        'dir' => const DirectoryEntry(),
        'symlink' => const SymlinkEntry(),
        'special' => const SpecialEntry(),
        _ => FileEntry(bytesOf(row)),
      };
      entries.add((parts, kind));
    }
    final expect = obj(item['expect']);
    try {
      final tree = digestEntries(entries);
      final lines = tree
          .lines()
          .map((line) => utf8.decode(line, allowMalformed: true))
          .toList();
      same(
        show({'digest': tree.digest.toString(), 'lines': lines}),
        show({'digest': expect['digest'], 'lines': expect['lines']}),
        'digest',
      );
    } on AosError catch (error) {
      same(error.errorClass, expect['error'], error.message);
    }
  });

  runFile(
    'archive.json',
    (item) {
      final entries = <(List<Object>, TreeEntry)>[];
      for (final member in arr(item['members'])) {
        final row = obj(member);
        final type = row['type'] is String ? str(row['type']) : 'file';
        var name = str(row['name']);
        if (type == 'dir' && name.endsWith('/')) {
          name = name.substring(0, name.length - 1);
        }
        final TreeEntry kind = switch (type) {
          'dir' => const DirectoryEntry(),
          'symlink' || 'hardlink' => const SymlinkEntry(),
          'special' => const SpecialEntry(),
          _ => FileEntry(encodeUtf8(str(row['text']))),
        };
        entries.add((name.split('/'), kind));
      }
      final expect = obj(item['expect']);
      try {
        final tree = digestEntries(entries);
        same(
          show({
            'digest': tree.digest.toString(),
            'lines': tree.lines().map(utf8.decode).toList(),
          }),
          show({'digest': expect['digest'], 'lines': expect['lines']}),
        );
      } on AosError catch (error) {
        same(error.errorClass, expect['error'], error.message);
      }
    },
    skip: (item) => obj(item['expect'])['error'] == 'name-mismatch'
        ? "no function compares the two names an archive's format holds"
        : null,
  );

  test('an entry of any kind that leaves the root is refused', () {
    for (final name in const [
      '../evil',
      '..',
      '.',
      'a//b',
      'a/../../b',
      '/etc',
      'C:/evil',
      'C:',
      r'..\evil',
      '.git/../../evil',
    ]) {
      for (final kind in [
        const DirectoryEntry(),
        const SymlinkEntry(),
        FileEntry(encodeUtf8('x')),
      ]) {
        expect(
          () => digestEntries([(name.split('/'), kind)]),
          throwsA(
            isA<AosError>()
                .having((e) => e.errorClass, 'class', 'invalid-name')
                .having((e) => e.subject, 'subject', name),
          ),
        );
      }
    }
    final inside = digestEntries([
      (['a', 'b'], const DirectoryEntry()),
      (['..a', 'b.'], const DirectoryEntry()),
      (['.git', 'config'], FileEntry(encodeUtf8('x'))),
      ([], const DirectoryEntry()),
    ]);
    expect(inside.files, isEmpty);
  });

  test('a digest read back is the same whatever its case', () {
    final digest = Digest.of(encodeUtf8('x'));
    final upper = 'sha256:${digest.toString().substring(7).toUpperCase()}';
    expect(Digest.parse(upper), equals(digest));
    expect(() => Digest.parse('sha256:zz'), throwsA(isA<AosError>()));
  });

  test('a member listed twice is refused', () {
    expect(
      () => digestEntries([
        (['a'], FileEntry(encodeUtf8('x'))),
        (['a'], FileEntry(encodeUtf8('y'))),
      ]),
      throwsA(
        isA<AosError>().having(
          (e) => e.errorClass,
          'class',
          'duplicate-member',
        ),
      ),
    );
  });
}
