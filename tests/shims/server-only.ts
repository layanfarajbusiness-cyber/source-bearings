/**
 * Stand-in for Next's `server-only` marker.
 *
 * That package exists to make a build fail when server code is imported into a
 * client bundle. It ships only with the web app, so a root test run cannot
 * resolve it — and a module's server-only-ness is not what these tests are
 * about. Next's own build still enforces the real guard.
 */
export {};
