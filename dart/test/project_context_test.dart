import 'dart:typed_data';

import 'package:coqui_aos/coqui_aos.dart';
import 'package:test/test.dart';

import 'support/support.dart';

/// The case's files, and the directories above them, as a filesystem.
class _ContextFs implements FileSystem {
  _ContextFs(List<String> files) {
    for (final path in files) {
      var at = path.lastIndexOf('/');
      while (at > 0) {
        entries[path.substring(0, at)] = FileKind.directory;
        at = path.lastIndexOf('/', at - 1);
      }
      entries[path] = FileKind.file;
    }
  }

  final Map<String, FileKind> entries = {};

  @override
  Metadata metadata(String path) {
    final kind = entries[path];
    if (kind == null) throw StateError('not found');
    return Metadata(kind, 0);
  }

  @override
  Uint8List read(String path, int max) => Uint8List(0);

  @override
  List<Object> list(String path) {
    if (entries[path] != FileKind.directory) throw StateError('not found');
    return [
      for (final candidate in entries.keys)
        if (candidate.lastIndexOf('/') > 0 &&
            candidate.substring(0, candidate.lastIndexOf('/')) == path)
          candidate.substring(path.length + 1),
    ];
  }
}

void main() {
  test('context.json', () async {
    var passed = 0;
    final failed = <String>[];
    for (final item in cases('context.json')) {
      final env = item['env'] == null ? <String, Object?>{} : obj(item['env']);
      final got = await contextFiles(
        _ContextFs(strings(item['files'])),
        root: item['root'] as String?,
        cwd: str(item['cwd']),
        agentsDir: env['AGENTS_DIR'] as String?,
        agentsContext: env['AGENTS_CONTEXT'] as String?,
        separator: item['os'] == 'windows' ? ';' : ':',
        native: strings(item['native']),
        delivered: strings(item['delivered']),
      );
      final expect = obj(item['expect']);
      final mismatches = [
        for (final (key, value) in [
          ('files', got.files),
          ('skipped', got.skipped),
          ('ignored', got.ignored),
          ('levels', got.levels),
        ])
          if (expect.containsKey(key)
              ? show(value) != show(expect[key])
              : key == 'ignored' && value.isNotEmpty)
            '$key ${show(value)}, expected ${show(expect[key])}',
      ];
      if (mismatches.isEmpty) {
        passed += 1;
      } else {
        failed.add('${item['id']}: ${mismatches.join('; ')}');
      }
    }
    print('context.json: $passed passed, 0 skipped, ${failed.length} failed');
    expect(failed, isEmpty, reason: 'context.json:\n${failed.join('\n')}');
  });
}
