/**
 * Module resolution, which is where a graph either earns its arrows or invents
 * them.
 *
 * Two extractors used to resolve imports, each with its own half-implementation:
 * one handled relative specifiers only, the other added a hardcoded guess at
 * `@/`. Neither read `tsconfig.json`, and neither followed a re-export. In a
 * repository that aliases its imports and barrels its components — which is
 * most of them — that means the component a page renders resolves to nothing,
 * the page appears to render nothing, and the interface reports a screen with
 * no contents. Not as an unknown: as an authoritative empty list.
 *
 * The rules these tests hold the resolver to:
 *
 *  - A specifier that looks local and points at nothing is BROKEN. It is a
 *    defect in the application, and calling it unknown would hide a real bug
 *    behind a limitation of Procli.
 *  - A bare specifier that is not in the snapshot is EXTERNAL, not broken.
 *    `react` is not missing; it is outside what was analysed.
 *  - A computed specifier is UNRESOLVED with a named limitation, and never
 *    resolved to whichever file looks closest.
 *  - Resolution never consults a display name or a similar-looking filename.
 */
import { describe, expect, it } from 'vitest';

import {
  createModuleResolver,
  type SourceFileLike,
} from '../../../packages/analysis/src/workspace/extract/module-resolution';

function files(entries: Readonly<Record<string, string>>): SourceFileLike[] {
  return Object.entries(entries).map(([path, content]) => ({ path, content }));
}

const TSCONFIG = JSON.stringify({
  compilerOptions: {
    baseUrl: '.',
    paths: {
      '@/*': ['src/*'],
      '@ui/*': ['packages/ui/src/*'],
      '@config': ['src/config/index.ts'],
    },
  },
});

describe('relative specifiers', () => {
  const resolver = createModuleResolver(
    files({
      'src/app/page.tsx': '',
      'src/components/Button.tsx': '',
      'src/components/index.ts': '',
      'src/lib/util.ts': '',
    }),
  );

  it('resolves a sibling with an extension added', () => {
    const result = resolver.resolveModule('src/components/index.ts', './Button');

    expect(result.kind).toBe('RESOLVED');
    expect(result.kind === 'RESOLVED' && result.path).toBe('src/components/Button.tsx');
  });

  it('resolves a parent-relative specifier', () => {
    const result = resolver.resolveModule('src/app/page.tsx', '../components/Button');

    expect(result.kind === 'RESOLVED' && result.path).toBe('src/components/Button.tsx');
  });

  it('resolves a directory to its index file', () => {
    const result = resolver.resolveModule('src/app/page.tsx', '../components');

    expect(result.kind === 'RESOLVED' && result.path).toBe('src/components/index.ts');
  });

  it('normalizes a specifier that walks up and back down', () => {
    const result = resolver.resolveModule('src/app/page.tsx', '../lib/../components/Button');

    expect(result.kind === 'RESOLVED' && result.path).toBe('src/components/Button.tsx');
  });

  /**
   * The distinction the whole module exists for. This looks local, so something
   * should be there, and there is not — a defect in the application rather than
   * a gap in the analysis.
   */
  it('reports a relative specifier pointing at nothing as broken', () => {
    const result = resolver.resolveModule('src/app/page.tsx', './Missing');

    expect(result.kind).toBe('BROKEN');
  });

  it('never resolves to a file with a merely similar name', () => {
    const result = resolver.resolveModule('src/app/page.tsx', '../components/Buttons');

    expect(result.kind).toBe('BROKEN');
  });
});

describe('tsconfig path aliases', () => {
  const resolver = createModuleResolver(
    files({
      'tsconfig.json': TSCONFIG,
      'src/app/page.tsx': '',
      'src/components/Button.tsx': '',
      'src/config/index.ts': '',
      'packages/ui/src/Card.tsx': '',
    }),
  );

  it('resolves a wildcard alias', () => {
    const result = resolver.resolveModule('src/app/page.tsx', '@/components/Button');

    expect(result.kind === 'RESOLVED' && result.path).toBe('src/components/Button.tsx');
    expect(result.kind === 'RESOLVED' && result.via).toBe('PATH_ALIAS');
  });

  it('resolves an alias that maps to a different package', () => {
    const result = resolver.resolveModule('src/app/page.tsx', '@ui/Card');

    expect(result.kind === 'RESOLVED' && result.path).toBe('packages/ui/src/Card.tsx');
  });

  it('resolves an exact, non-wildcard alias', () => {
    const result = resolver.resolveModule('src/app/page.tsx', '@config');

    expect(result.kind === 'RESOLVED' && result.path).toBe('src/config/index.ts');
  });

  /**
   * An alias is a declaration that this prefix is local. A declared prefix
   * resolving to nothing is therefore broken, not external — the repository
   * said where to look and there was nothing there.
   */
  it('reports an aliased specifier pointing at nothing as broken', () => {
    const result = resolver.resolveModule('src/app/page.tsx', '@/components/Ghost');

    expect(result.kind).toBe('BROKEN');
  });

  it('prefers the longest matching alias prefix', () => {
    const scoped = createModuleResolver(
      files({
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            paths: { '@/*': ['src/*'], '@/deep/*': ['other/*'] },
          },
        }),
        'src/deep/a.ts': '',
        'other/a.ts': '',
      }),
    );

    expect(scoped.resolveModule('x.ts', '@/deep/a')).toMatchObject({
      kind: 'RESOLVED',
      path: 'other/a.ts',
    });
  });

  it('falls back to the conventional @/ root when no tsconfig declares one', () => {
    const conventional = createModuleResolver(
      files({ 'src/components/Button.tsx': '', 'app/page.tsx': '' }),
    );

    expect(conventional.resolveModule('app/page.tsx', '@/components/Button')).toMatchObject({
      kind: 'RESOLVED',
      path: 'src/components/Button.tsx',
    });
  });

  it('reads a tsconfig containing comments and trailing commas', () => {
    const lenient = createModuleResolver(
      files({
        'tsconfig.json': [
          '{',
          '  // the alias every file uses',
          '  "compilerOptions": {',
          '    "paths": { "~/*": ["app/*"], },',
          '  },',
          '}',
        ].join('\n'),
        'app/thing.ts': '',
      }),
    );

    expect(lenient.resolveModule('x.ts', '~/thing')).toMatchObject({
      kind: 'RESOLVED',
      path: 'app/thing.ts',
    });
  });

  /**
   * A tsconfig that cannot be parsed must not silently become "no aliases".
   * Every aliased import in the repository would then read as broken, and the
   * interface would report hundreds of defects that are really one unreadable
   * config file.
   */
  it('says so when a tsconfig could not be read, rather than reporting every alias broken', () => {
    const invalid = createModuleResolver(
      files({ 'tsconfig.json': '{ this is not json', 'somewhere/deep/thing.ts': '' }),
    );

    expect(invalid.limitationCodes).toContain('TSCONFIG_NOT_PARSEABLE');

    // The alias that would have reached this file is unreadable, so the
    // reference is unresolved for a stated reason. It is emphatically not
    // broken: the reference is fine and Procli could not follow it, and
    // reporting otherwise would put one unreadable config file on screen as
    // hundreds of application defects.
    const result = invalid.resolveModule('x.ts', '~/thing');
    expect(result.kind).toBe('UNRESOLVED');
    expect(result.kind === 'UNRESOLVED' && result.limitation).toBe('TSCONFIG_NOT_PARSEABLE');
  });

  it('still resolves through the conventional root when an unreadable tsconfig allows it', () => {
    const invalid = createModuleResolver(
      files({ 'tsconfig.json': '{ this is not json', 'src/thing.ts': '' }),
    );

    // A worse answer would be to refuse. The convention reaches the file, the
    // resolver says which rule it used, and the unreadable config is recorded
    // as a limitation on the resolver for anybody auditing the run.
    expect(invalid.resolveModule('x.ts', '@/thing')).toMatchObject({
      kind: 'RESOLVED',
      path: 'src/thing.ts',
      via: 'CONVENTIONAL_ROOT',
    });
    expect(invalid.limitationCodes).toContain('TSCONFIG_NOT_PARSEABLE');
  });
});

describe('specifiers that leave the snapshot', () => {
  const resolver = createModuleResolver(
    files({ 'app/page.tsx': '', 'packages/ui/src/index.ts': '' }),
  );

  it('reports a third-party package as external, not broken', () => {
    const result = resolver.resolveModule('app/page.tsx', 'react');

    expect(result.kind).toBe('EXTERNAL');
    expect(result.kind === 'EXTERNAL' && result.packageName).toBe('react');
  });

  it('keeps the package name of a scoped subpath import', () => {
    const result = resolver.resolveModule('app/page.tsx', '@stripe/stripe-js/pure');

    expect(result.kind === 'EXTERNAL' && result.packageName).toBe('@stripe/stripe-js');
  });

  it('treats next/link as external, since the framework is not the application', () => {
    expect(resolver.resolveModule('app/page.tsx', 'next/link').kind).toBe('EXTERNAL');
  });
});

describe('specifiers that cannot be read at all', () => {
  const resolver = createModuleResolver(files({ 'app/page.tsx': '' }));

  it('reports an empty specifier as unresolved with a reason', () => {
    const result = resolver.resolveModule('app/page.tsx', '   ');

    expect(result.kind).toBe('UNRESOLVED');
    expect(result.kind === 'UNRESOLVED' && result.limitation).toBe('SPECIFIER_NOT_A_LITERAL');
  });

  it('reports a computed specifier as unresolved, never as a nearby file', () => {
    const result = resolver.resolveModule('app/page.tsx', './providers/${provider}');

    expect(result.kind).toBe('UNRESOLVED');
    expect(result.kind === 'UNRESOLVED' && result.limitation).toBe(
      'SPECIFIER_DEPENDS_ON_RUNTIME_VALUE',
    );
  });

  it('carries the literal through so the reference stays visible', () => {
    const result = resolver.resolveModule('app/page.tsx', './providers/${provider}');

    expect(result.kind === 'UNRESOLVED' && result.specifier).toBe('./providers/${provider}');
  });
});

describe('following an export to where it is defined', () => {
  const resolver = createModuleResolver(
    files({
      'src/app/page.tsx': '',
      // A barrel: the specifier a page imports from is not where the component
      // lives, and a single-hop resolver stops here and finds nothing.
      'src/components/index.ts': [
        "export { Button } from './Button';",
        "export { default as Card } from './Card';",
        "export * from './forms';",
        "export { Button as PrimaryButton } from './Button';",
      ].join('\n'),
      'src/components/Button.tsx': 'export function Button() { return null; }',
      'src/components/Card.tsx': 'export default function Card() { return null; }',
      'src/components/forms/index.ts': "export { TextField } from './TextField';",
      'src/components/forms/TextField.tsx': 'export function TextField() { return null; }',
    }),
  );

  it('follows a named re-export to the defining module', () => {
    const result = resolver.resolveExport('src/app/page.tsx', '@/components', 'Button');

    expect(result.kind === 'RESOLVED' && result.path).toBe('src/components/Button.tsx');
    expect(result.kind === 'RESOLVED' && result.exportName).toBe('Button');
  });

  it('follows a renamed re-export and reports the name at the far end', () => {
    const result = resolver.resolveExport('src/app/page.tsx', '@/components', 'PrimaryButton');

    expect(result.kind === 'RESOLVED' && result.path).toBe('src/components/Button.tsx');
    // The local alias is not the definition's name, and conflating them makes
    // one component look like two.
    expect(result.kind === 'RESOLVED' && result.exportName).toBe('Button');
  });

  it('follows a default export renamed on the way out', () => {
    const result = resolver.resolveExport('src/app/page.tsx', '@/components', 'Card');

    expect(result.kind === 'RESOLVED' && result.path).toBe('src/components/Card.tsx');
    expect(result.kind === 'RESOLVED' && result.exportName).toBe('default');
  });

  it('follows a star re-export through two barrels', () => {
    const result = resolver.resolveExport('src/app/page.tsx', '@/components', 'TextField');

    expect(result.kind === 'RESOLVED' && result.path).toBe(
      'src/components/forms/TextField.tsx',
    );
  });

  it('records the hops it took, so the inspector can show the chain', () => {
    const result = resolver.resolveExport('src/app/page.tsx', '@/components', 'TextField');

    expect(result.kind === 'RESOLVED' && result.hops).toEqual([
      'src/components/index.ts',
      'src/components/forms/index.ts',
      'src/components/forms/TextField.tsx',
    ]);
  });

  it('stops at the module itself when the export is defined there', () => {
    const result = resolver.resolveExport('src/app/page.tsx', '@/components/Button', 'Button');

    expect(result.kind === 'RESOLVED' && result.path).toBe('src/components/Button.tsx');
  });

  it('reports an export the barrel does not carry as broken', () => {
    const result = resolver.resolveExport('src/app/page.tsx', '@/components', 'Nonexistent');

    expect(result.kind).toBe('BROKEN');
  });
});

describe('re-export chains that would hang a naive walk', () => {
  it('survives two modules re-exporting from each other', () => {
    const resolver = createModuleResolver(
      files({
        'a.ts': "export * from './b';",
        'b.ts': "export * from './a';",
      }),
    );

    const result = resolver.resolveExport('x.ts', './a', 'Thing');

    expect(result.kind).toBe('BROKEN');
  });

  it('stops and says so when a chain is longer than it will follow', () => {
    const depth = 40;
    const entries: Record<string, string> = {};
    for (let index = 0; index < depth; index += 1) {
      entries[`m${index}.ts`] = `export * from './m${index + 1}';`;
    }
    entries[`m${depth}.ts`] = 'export function Deep() { return null; }';

    const resolver = createModuleResolver(files(entries));
    const result = resolver.resolveExport('x.ts', './m0', 'Deep');

    // Either it followed the chain or it gave up honestly. It must not claim a
    // resolution it did not reach.
    if (result.kind === 'UNRESOLVED') {
      expect(result.limitation).toBe('RE_EXPORT_CHAIN_TOO_DEEP');
    } else {
      expect(result).toMatchObject({ kind: 'RESOLVED', path: `m${depth}.ts` });
    }
  });
});

describe('determinism', () => {
  /**
   * Resolution order must not depend on the order files were listed in. It
   * decides which file a component's arrows point at, and a graph whose arrows
   * move between runs cannot be compared between commits.
   */
  it('resolves identically however the files were ordered', () => {
    const entries = {
      'tsconfig.json': TSCONFIG,
      'src/app/page.tsx': '',
      'src/components/Button.tsx': '',
      'src/components/index.ts': "export { Button } from './Button';",
    };

    const forwards = createModuleResolver(files(entries));
    const backwards = createModuleResolver(files(entries).reverse());

    expect(forwards.resolveModule('src/app/page.tsx', '@/components')).toEqual(
      backwards.resolveModule('src/app/page.tsx', '@/components'),
    );
    expect(forwards.resolveExport('src/app/page.tsx', '@/components', 'Button')).toEqual(
      backwards.resolveExport('src/app/page.tsx', '@/components', 'Button'),
    );
  });

  it('prefers .ts over .js deterministically when both exist', () => {
    const resolver = createModuleResolver(files({ 'a/thing.ts': '', 'a/thing.js': '' }));

    expect(resolver.resolveModule('x.ts', './a/thing')).toMatchObject({
      kind: 'RESOLVED',
      path: 'a/thing.ts',
    });
  });

  it('never executes or imports anything from the snapshot', () => {
    // A resolver that required a module to learn where it points would run
    // repository code. The contract is that resolution is text over a file list.
    const resolver = createModuleResolver(
      files({ 'evil.ts': 'process.exit(1); export const X = 1;', 'x.ts': '' }),
    );

    expect(resolver.resolveModule('x.ts', './evil')).toMatchObject({ kind: 'RESOLVED' });
  });
});

describe('path normalization', () => {
  const resolver = createModuleResolver(files({ 'src/a/b.ts': '', 'x.ts': '' }));

  it('accepts a windows-style file path', () => {
    expect(resolver.resolveModule('x.ts', './src\\a\\b')).toMatchObject({
      kind: 'RESOLVED',
      path: 'src/a/b.ts',
    });
  });

  it('accepts a leading ./ on the file it resolves from', () => {
    expect(resolver.resolveModule('./x.ts', './src/a/b')).toMatchObject({
      kind: 'RESOLVED',
      path: 'src/a/b.ts',
    });
  });

  it('collapses duplicate separators', () => {
    expect(resolver.resolveModule('x.ts', './src//a//b')).toMatchObject({
      kind: 'RESOLVED',
      path: 'src/a/b.ts',
    });
  });
});
