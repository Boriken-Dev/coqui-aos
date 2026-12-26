import 'package:coqui_aos/coqui_aos.dart';
import 'package:test/test.dart';

import 'support/env_support.dart' show envData, factsOf, stringMap;
import 'support/g2_support.dart';
import 'support/support.dart';

Document manifest([Map<String, Object> server = const {}]) => {
  'mcp': <String, Object>{
    'servers': <Object>[
      <String, Object>{
        'name': 'docs',
        'transport': 'stdio',
        'command': 'node',
        ...server,
      },
    ],
  },
};

final facts = Facts('linux')
  ..root = '/ov/tools'
  ..identity = 'tools'
  ..hostEnv = {'DOCS_TOKEN': 's3cret', 'EMPTY': ''}
  ..grants = {
    'env': ['DOCS_TOKEN', 'EMPTY'],
    'secret': ['docs'],
  }
  ..secrets = {'docs': 's3cret'};

void main() {
  runFile('servers.json', (item) {
    final raw = obj(item['facts']);
    final overlays = <String, Document>{
      for (final entry in obj(item['overlays']).entries)
        entry.key: documentOf(entry.value),
    };
    final shared = factsOf(raw);
    final files = item['files'];
    final active = <(Document, Facts)>[
      for (final name in compositionOrder(
        overlays,
        resolve(overlays, strings(item['requested'])).installOrder,
      ))
        (
          overlays[name]!,
          shared.copyWith(
            identity: name,
            root: str(obj(raw['roots'])[name]),
            tree: files is Map<String, Object?> && files[name] != null
                ? treeOf(files[name])
                : OverlayTree.empty(),
          ),
        ),
    ];
    final base = Environment([
      for (final e in stringMap(raw['base_env']).entries) (e.key, e.value),
    ], raw['os'] == 'windows');
    final composed = composedEnvironment(active, base, {}, []);
    final (own, chosen) = active.firstWhere(
      (each) => each.$2.identity == str(item['identity']),
    );
    Map<String, Object?> got;
    try {
      final result = serverEnvironment(
        composed.env!,
        own,
        chosen,
        str(item['server']),
      );
      got = {'env': envData(result.env), 'ungranted': result.ungranted};
    } on AosError catch (error) {
      got = {'error': error.errorClass, 'subject': error.subject};
    }
    if (!valuesEqual(got, item['expect'])) throw StateError('got ${show(got)}');
  });

  test("names are what the server's own entries set", () {
    final session = Environment([('HOME', '/home/u'), ('MODE', 'session')]);
    final result = serverEnvironment(
      session,
      manifest({
        'env': <String, Object>{
          'MODE': <String, Object>{'value': 'x', 'if_unset': true},
          'LEFT': <String, Object>{
            'provider': 'env',
            'key': 'NOT_GRANTED',
            'optional': true,
          },
          'TOKEN': <String, Object>{'secret': 'docs'},
          'PATH': '/bin',
          'EMPTY': 'entry',
        },
        'env_passthrough': <Object>['DOCS_TOKEN', 'EMPTY', 'OTHER'],
      }),
      facts,
      'docs',
    );
    expect(result.names, ['DOCS_TOKEN', 'EMPTY', 'TOKEN', 'PATH']);
    expect(result.env.get('EMPTY'), 'entry');
    expect(result.ungranted, ['env:NOT_GRANTED', 'env:OTHER']);
    expect(
      [for (final item in result.nonDefaults) (item.id, item.subject)],
      [
        ('env-passthrough', 'DOCS_TOKEN'),
        ('env-passthrough', 'EMPTY'),
        ('env-sensitive', 'PATH'),
        ('secret-read', 'secret:docs'),
      ],
    );
    expect(
      result.env.isSecret('TOKEN') && result.env.isSecret('DOCS_TOKEN'),
      isTrue,
    );
    expect('$result ${result.env}', isNot(contains('s3cret')));
    expect(session.values(), [('HOME', '/home/u'), ('MODE', 'session')]);
  });

  test('only a declared stdio server has an environment', () {
    final Document remote = {
      'mcp': <String, Object>{
        'servers': <Object>[
          <String, Object>{
            'name': 'docs',
            'transport': 'streamable-http',
            'url': 'https://x.example',
          },
        ],
      },
    };
    for (final (given, name) in [
      (manifest(), 'other'),
      (remote, 'docs'),
      (<String, Object>{}, 'docs'),
    ]) {
      expect(
        () => serverEnvironment(Environment(), given, facts, name),
        throwsA(
          isA<AosError>()
              .having((e) => e.errorClass, 'class', 'unresolved-reference')
              .having((e) => e.subject, 'subject', name),
        ),
      );
    }
  });

  test('an error names the variable and holds no secret', () {
    for (final text in [r'${DOCS_TOKEN}', r'${NOT_GIVEN}']) {
      expect(
        () => serverEnvironment(
          Environment(),
          manifest({
            'env': <String, Object>{'MODE': text},
            'env_passthrough': <Object>['DOCS_TOKEN'],
          }),
          facts,
          'docs',
        ),
        throwsA(
          isA<AosError>()
              .having((e) => e.subject, 'subject', 'MODE')
              .having((e) => '$e', 'text', isNot(contains('s3cret'))),
        ),
      );
    }
  });

  test('an env entry that leaves the overlay is refused', () {
    for (final (env, subject) in [
      (
        <String, Object>{
          'X': <String, Object>{'path': '../x'},
        },
        '../x',
      ),
      (
        <String, Object>{
          'X': <String, Object>{'path': '/etc/x'},
        },
        '/etc/x',
      ),
      (<String, Object>{'A=B': 'x'}, 'A=B'),
    ]) {
      for (final run in [
        () => effective({'env': env}, facts),
        () => serverEnvironment(
          Environment(),
          manifest({'env': env}),
          facts,
          'docs',
        ),
      ]) {
        expect(
          run,
          throwsA(
            isA<AosError>()
                .having((e) => e.errorClass, 'class', 'invalid-reference')
                .having((e) => e.subject, 'subject', subject),
          ),
        );
      }
    }
  });
}
