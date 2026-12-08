/**
 * Providers from libraries no adapter knows.
 *
 * Well-known providers are listed by package, which the library documents.
 * Anything else named `…Provider` is *inferred* transparent: the name is a
 * strong convention, not a proof, and X-ray says which of the two it was.
 */
import { drawn, transparent, type ComponentSemantic, type PackageComponentRef } from './types';

const KNOWN_PROVIDERS: ReadonlyArray<{ readonly specifier: RegExp; readonly names: RegExp }> = [
  { specifier: /^next-themes$/, names: /^ThemeProvider$/ },
  { specifier: /^@tanstack\/react-query$/, names: /^QueryClientProvider$/ },
  { specifier: /^next-auth\/react$/, names: /^SessionProvider$/ },
  { specifier: /^react-redux$/, names: /^Provider$/ },
  { specifier: /^react-intl$/, names: /^IntlProvider$/ },
  { specifier: /^next-intl$/, names: /^NextIntlClientProvider$/ },
  { specifier: /^@clerk\/nextjs$/, names: /^ClerkProvider$/ },
  { specifier: /^jotai$/, names: /^Provider$/ },
  { specifier: /^@apollo\/client/, names: /^ApolloProvider$/ },
  { specifier: /^urql$/, names: /^Provider$/ },
  { specifier: /^swr$/, names: /^SWRConfig$/ },
  { specifier: /^styled-components$/, names: /^ThemeProvider$/ },
  { specifier: /^@emotion\/react$/, names: /^ThemeProvider$/ },
  { specifier: /^react-hot-toast$/, names: /^Toaster$/ },
  { specifier: /^sonner$/, names: /^Toaster$/ },
  { specifier: /^@vercel\/analytics/, names: /^Analytics$/ },
  { specifier: /^@vercel\/speed-insights/, names: /^SpeedInsights$/ },
];

/** Icon libraries: every export is an icon. */
const ICON_PACKAGES = /^(lucide-react|@heroicons\/react(\/.*)?|react-icons(\/.*)?|@radix-ui\/react-icons|@tabler\/icons-react|@phosphor-icons\/react|react-feather|@mui\/icons-material(\/.*)?)$/;

export function genericSemantic(ref: PackageComponentRef): ComponentSemantic | undefined {
  const leaf = ref.path[ref.path.length - 1] ?? '';
  if (ICON_PACKAGES.test(ref.specifier)) return drawn('ICON', 'Icon');
  if (KNOWN_PROVIDERS.some((entry) => entry.specifier.test(ref.specifier) && entry.names.test(leaf))) {
    return transparent('LIBRARY_PROVIDER', 'KNOWN_LIBRARY_TRANSPARENT');
  }
  if (/Provider$/.test(leaf)) return transparent('LIBRARY_PROVIDER', 'INFERRED_TRANSPARENT');
  return undefined;
}
