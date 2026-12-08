/**
 * Structural wrappers disappear from Page View; library parts become controls.
 *
 * The failure these guard against is a page whose main object is a box reading
 * "BOUNDED COMPONENT — LocaleContext.Provider — its internals were not
 * reconstructed", sitting where the Home page should be.
 */
import { describe, expect, it } from 'vitest';
import type { StaticPageModel } from '@procli/contracts';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { semanticFor } from '../../../packages/analysis/src/builder-only/component-semantics';
import { allNodes, pageSubtree } from './helpers';

const PAGE = 'app/page.tsx';

function build(files: Record<string, string>): StaticPageModel {
  return extractStaticPageModel({
    routeSubjectId: 'sub_home',
    snapshotId: 'snp_1',
    pageFile: PAGE,
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
  });
}

describe('transparent wrappers', () => {
  it('draws through a createContext provider and records it for X-ray as proven', () => {
    const model = build({
      [PAGE]: [
        "import { createContext } from 'react';",
        'const LocaleContext = createContext("en");',
        'export default function Home() {',
        '  return <LocaleContext.Provider value="en"><h1>Welcome home</h1></LocaleContext.Provider>;',
        '}',
      ].join('\n'),
    });

    const nodes = allNodes(model);
    expect(nodes.some((node) => node.kind === 'COMPONENT')).toBe(false);
    const heading = nodes.find((node) => node.kind === 'HEADING');
    expect(heading?.text?.literal).toBe('Welcome home');
    expect(heading?.wrappers).toEqual([
      expect.objectContaining({
        role: 'CONTEXT_PROVIDER',
        name: 'LocaleContext.Provider',
        confidence: 'PROVEN_TRANSPARENT',
      }),
    ]);
  });

  it('follows an imported context through to its provider', () => {
    const model = build({
      'lib/locale.ts': "import React from 'react';\nexport const LocaleContext = React.createContext('en');",
      [PAGE]: [
        "import { LocaleContext } from '../lib/locale';",
        'export default function Home() {',
        '  return <LocaleContext.Provider value="en"><p>Hi</p></LocaleContext.Provider>;',
        '}',
      ].join('\n'),
    });
    const text = allNodes(model).find((node) => node.text?.literal === 'Hi');
    expect(text?.wrappers?.[0]?.confidence).toBe('PROVEN_TRANSPARENT');
  });

  it('treats fragments, StrictMode and known library providers as transparent', () => {
    const model = build({
      [PAGE]: [
        "import React, { StrictMode } from 'react';",
        "import { ThemeProvider } from 'next-themes';",
        "import { AcmeProvider } from 'acme-sdk';",
        'export default function Home() {',
        '  return (',
        '    <StrictMode><ThemeProvider><AcmeProvider><React.Fragment><main>Body</main></React.Fragment></AcmeProvider></ThemeProvider></StrictMode>',
        '  );',
        '}',
      ].join('\n'),
    });

    const main = allNodes(model).find((node) => node.sourceName === 'main');
    expect(main?.wrappers?.map((wrapper) => [wrapper.role, wrapper.confidence])).toEqual([
      ['STRICT_MODE', 'PROVEN_TRANSPARENT'],
      ['LIBRARY_PROVIDER', 'KNOWN_LIBRARY_TRANSPARENT'],
      ['LIBRARY_PROVIDER', 'INFERRED_TRANSPARENT'],
      ['FRAGMENT', 'PROVEN_TRANSPARENT'],
    ]);
    expect(allNodes(model).some((node) => node.kind === 'COMPONENT')).toBe(false);
  });

  it('turns a Suspense fallback into a loading state', () => {
    const model = build({
      [PAGE]: [
        "import { Suspense } from 'react';",
        'export default function Home() {',
        '  return <Suspense fallback={<p>Loading feed</p>}><section>Feed</section></Suspense>;',
        '}',
      ].join('\n'),
    });

    const loading = model.states.find((state) => state.kind === 'LOADING');
    expect(loading).toBeDefined();
    const fallback = allNodes(model).find((node) => node.text?.literal === 'Loading feed');
    expect(fallback?.stateIds).toContain(loading?.id);
  });
});

describe('namespace and member resolution', () => {
  it('reads a Radix namespace import as controls', () => {
    const model = build({
      [PAGE]: [
        "import * as Dialog from '@radix-ui/react-dialog';",
        'export default function Home() {',
        '  return (',
        '    <Dialog.Root>',
        '      <Dialog.Trigger>Open settings</Dialog.Trigger>',
        '      <Dialog.Portal><Dialog.Content><Dialog.Title>Settings</Dialog.Title></Dialog.Content></Dialog.Portal>',
        '    </Dialog.Root>',
        '  );',
        '}',
      ].join('\n'),
    });

    const kinds = pageSubtree(model).map((node) => node.kind);
    expect(kinds).toEqual(expect.arrayContaining(['BUTTON', 'DIALOG', 'HEADING']));
    expect(kinds).not.toContain('COMPONENT');
  });

  it('follows a shadcn alias (`const Dialog = DialogPrimitive.Root`) through a barrel export', () => {
    const model = build({
      'components/ui/dialog.tsx': [
        "import * as DialogPrimitive from '@radix-ui/react-dialog';",
        'const Dialog = DialogPrimitive.Root;',
        'const DialogTrigger = DialogPrimitive.Trigger;',
        'export { Dialog, DialogTrigger };',
      ].join('\n'),
      [PAGE]: [
        "import { Dialog, DialogTrigger } from '../components/ui/dialog';",
        'export default function Home() {',
        '  return <Dialog><DialogTrigger asChild><button>Edit profile</button></DialogTrigger></Dialog>;',
        '}',
      ].join('\n'),
    });

    const button = allNodes(model).find((node) => node.kind === 'BUTTON');
    expect(button?.sourceName).toBe('button');
    expect(button?.wrappers?.map((wrapper) => wrapper.role)).toEqual(['PRIMITIVE_ROOT', 'SLOT']);
  });

  it('resolves a local namespace import to the exported component', () => {
    const model = build({
      'components/ui/index.ts': "export { Card } from './card';",
      'components/ui/card.tsx': 'export function Card({ children }) { return <article className="card">{children}</article>; }',
      [PAGE]: [
        "import * as UI from '../components/ui';",
        'export default function Home() { return <UI.Card><p>Inside</p></UI.Card>; }',
      ].join('\n'),
    });
    expect(allNodes(model).some((node) => node.sourceName === 'article')).toBe(true);
  });

  it('resolves a statically declared object of components', () => {
    const model = build({
      [PAGE]: [
        'function Header() { return <header>Top</header>; }',
        'const Parts = { Header };',
        'export default function Home() { return <Parts.Header />; }',
      ].join('\n'),
    });
    expect(allNodes(model).some((node) => node.sourceName === 'header')).toBe(true);
  });

  it('draws a styled or motion element as that element', () => {
    const model = build({
      [PAGE]: [
        "import styled from 'styled-components';",
        "import { motion } from 'framer-motion';",
        'const Nav = styled.nav`display: flex;`;',
        'export default function Home() { return <div><Nav>Menu</Nav><motion.section>Hero</motion.section></div>; }',
      ].join('\n'),
    });
    const names = allNodes(model).map((node) => [node.sourceName, node.kind]);
    expect(names).toEqual(expect.arrayContaining([['Nav', 'REGION'], ['motion.section', 'REGION']]));
  });

  it('follows next/dynamic to the component it loads', () => {
    const model = build({
      'components/Chart.tsx': 'export default function Chart() { return <figure>Chart</figure>; }',
      [PAGE]: [
        "import dynamic from 'next/dynamic';",
        "const Chart = dynamic(() => import('../components/Chart'));",
        'export default function Home() { return <Chart />; }',
      ].join('\n'),
    });
    expect(allNodes(model).some((node) => node.sourceName === 'figure')).toBe(true);
  });

  it('still bounds a package component no adapter describes', () => {
    const model = build({
      [PAGE]: "import { Chart } from 'chart-lib';\nexport default function Home() { return <Chart />; }",
    });
    const chart = allNodes(model).find((node) => node.sourceName === 'Chart');
    expect(chart?.kind).toBe('COMPONENT');
    expect(chart?.limitationCodes).toContain('PACKAGE_COMPONENT_OPAQUE');
  });
});

describe('the semantics registry', () => {
  it('maps Radix parts by family, including full part names', () => {
    expect(semanticFor({ specifier: '@radix-ui/react-tabs', path: ['List'] })).toMatchObject({ visualKind: 'LIST' });
    expect(semanticFor({ specifier: '@radix-ui/react-tabs', path: ['TabsTrigger'] })).toMatchObject({ visualKind: 'BUTTON' });
    expect(semanticFor({ specifier: '@radix-ui/react-checkbox', path: ['Root'] })).toMatchObject({ visualKind: 'FIELD' });
    expect(semanticFor({ specifier: 'radix-ui', path: ['DropdownMenu', 'Item'] })).toMatchObject({ visualKind: 'BUTTON' });
  });

  it('knows Headless UI and MUI basics', () => {
    expect(semanticFor({ specifier: '@headlessui/react', path: ['MenuButton'] })).toMatchObject({ visualKind: 'BUTTON' });
    expect(semanticFor({ specifier: '@headlessui/react', path: ['Menu', 'Button'] })).toMatchObject({ visualKind: 'BUTTON' });
    expect(semanticFor({ specifier: '@mui/material', path: ['TextField'] })).toMatchObject({ visualKind: 'FIELD' });
    expect(semanticFor({ specifier: '@mui/material/Button', path: ['default'] })).toMatchObject({ visualKind: 'BUTTON' });
  });
});
