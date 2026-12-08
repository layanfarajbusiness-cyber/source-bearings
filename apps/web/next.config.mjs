import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDirectory = path.dirname(fileURLToPath(import.meta.url));

const localDemo = process.env.NODE_ENV === 'development' && process.env.SOURCE_BEARINGS_DEMO === '1';

function requireHttpsOrigin(name) {
  let url;
  try {
    url = new URL(process.env[name]);
  } catch {
    throw new Error(`${name} must be an HTTPS origin.`);
  }
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash
      || url.username || url.password) {
    throw new Error(`${name} must be an HTTPS origin without a path, query, credentials, or fragment.`);
  }
}

if (process.env.NODE_ENV === 'production') {
  if (process.env.PROCLI_WEB_FIXTURES === '1') {
    throw new Error('PROCLI_WEB_FIXTURES=1 is forbidden in production.');
  }
  requireHttpsOrigin('PROCLI_WEB_PUBLIC_ORIGIN');
  requireHttpsOrigin('PROCLI_API_URL');
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  output: 'standalone',
  outputFileTracingRoot: path.resolve(appDirectory, '../..'),
  poweredByHeader: false,
  // Every workspace package the app imports is listed. `@procli/analysis` and
  // `@procli/domain` resolved through the root tsconfig paths before they were
  // named here, which built correctly and by accident — a dependency nothing
  // declares is one a future resolver change can drop without warning.
  transpilePackages: [
    "@procli/ui",
    "@procli/contracts",
    "@procli/api-client",
    "@procli/analysis",
    "@procli/domain",
  ],
  // Old addresses still arrive from bookmarks, emails and the GitHub App's
  // configured callback. Each lands on the page that now answers it rather
  // than on a 404.
  async redirects() {
    return [
      { source: '/understand', destination: '/understand/repositories', permanent: false },
      { source: '/repositories', destination: '/understand/repositories', permanent: false },
      {
        source: '/understand/projects/:projectId/:path*',
        destination: '/understand/workspace/:projectId/:path*',
        permanent: true,
      },
      { source: '/projects/:path*', destination: '/understand/repositories', permanent: true },
      { source: '/projects', destination: '/understand/repositories', permanent: true },
      { source: '/review/:path*', destination: '/understand/repositories', permanent: true },
      { source: '/invitations', destination: '/understand/repositories', permanent: true },
    ];
  },
  async headers() {
    const headers = [{
      source: '/(.*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self' 'unsafe-inline' https://*.clerk.accounts.dev; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://*.clerk.accounts.dev https://api.clerk.com; frame-src https://*.clerk.accounts.dev; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self' https://*.clerk.accounts.dev" },
      ],
    }];
    if (localDemo) {
      // Next's development bundle uses eval for source maps. Scope that
      // allowance to the loopback sample page and keep it out of production.
      for (const source of ['/', '/demo']) headers.push({
        source,
        headers: [{
          key: 'Content-Security-Policy',
          value: "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'none'",
        }],
      });
    }
    return headers;
  },
};

export default nextConfig;
