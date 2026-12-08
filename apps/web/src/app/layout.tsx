import * as React from 'react';
import type { Metadata } from 'next';

import { demoMode } from '../demo-mode';
import { AccountControls } from '../shared/ui/AccountControls';
import { previewEnabled } from '../server/preview';

import '../styles/tokens.css';
import '../styles/brand.css';
import '../styles/base.css';
import '../styles/components.css';
import '../styles/workspace.css';
import '../styles/shared.css';
import '../styles/builder-only.css';
import '../styles/routes-workspace.css';
import '../styles/builder-only-journeys.css';
import '../styles/builder-only-data-flow.css';
import '../styles/builder-only-gaps.css';
import '../styles/builder-only-shell.css';

export const metadata: Metadata = {
  title: 'Source Bearings',
  icons: { icon: '/source-bearings-mark.svg' },
  description: 'Map an application’s routes, user journeys, and data flows from its source code. Follow each connection to the file and line behind it.'
};

/**
 * Applies the stored theme before first paint so the page never flashes the
 * wrong one. Falls back to the operating system preference.
 */
const THEME_SCRIPT = `
(function () {
  try {
    var stored = window.localStorage.getItem('procli.theme');
    var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = stored || (prefersDark ? 'dark' : 'light');
  } catch (error) {
    document.documentElement.dataset.theme = 'light';
  }
})();
`;

/**
 * Wraps the tree in Clerk's provider, or does not.
 *
 * `ClerkProvider` throws at render without a publishable key, so a preview
 * deployment — which holds no Clerk keys by design — has to skip it entirely
 * rather than render it empty. The import is dynamic so the provider is not
 * pulled into a build that will never mount it.
 */
async function AuthProvider({ children }: { children: React.ReactNode }): Promise<React.JSX.Element> {
  if (previewEnabled()) return <>{children}</>;
  const { ClerkProvider } = await import('@clerk/nextjs');
  return <ClerkProvider dynamic>{children}</ClerkProvider>;
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <html lang="en" data-theme="light">
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        {demoMode() ? children : (
          <AuthProvider>
            <AccountControls />
            {children}
          </AuthProvider>
        )}
      </body>
    </html>
  );
}
