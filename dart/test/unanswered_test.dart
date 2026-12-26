// Vectors the library has no function for: what it does have is checked, and each case is counted
// as skipped.
import 'package:coqui_aos/coqui_aos.dart';
import 'package:test/test.dart';

import 'support/support.dart';

void main() {
  test("harness.json: the manifests are valid and a harness's context", () {
    for (final item in cases('harness.json')) {
      final manifest = documentOf(item['manifest']);
      final files = item['files'];
      final tree = OverlayTree.fromPaths(files == null ? [] : strings(files));
      expect(validate(manifest), isEmpty, reason: str(item['id']));
      expect(
        harnessContextOf(manifest, str(item['harness']), tree),
        strings(obj(item['expect'])['context']),
        reason: str(item['id']),
      );
    }
  });

  test('commands.json: the manifests are valid', () {
    for (final item in cases('commands.json')) {
      for (final manifest in obj(item['overlays']).values) {
        expect(
          validate(documentOf(manifest)),
          isEmpty,
          reason: str(item['id']),
        );
      }
    }
  });

  Never unreached(Case item) => fail('a skipped case ran');
  runFile(
    'harness.json',
    unreached,
    skip: (_) =>
        "no function gives a harness's hints together; its context is checked",
  );
  runFile(
    'commands.json',
    unreached,
    skip: (_) =>
        'no function lists the commands overlays expose; the manifests are checked',
  );
}
