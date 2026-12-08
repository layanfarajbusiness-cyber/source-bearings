/**
 * Clerk's prebuilt authentication components.
 *
 * Buttons and menus are controls; full prebuilt screens are forms whose
 * internals Clerk draws. The visibility gates (`SignedIn`, `SignedOut`,
 * `Show`, `Protect`) render their children only for some visitors: they are
 * drawn through, and X-ray names the gate, because which visitor the replica
 * shows is a runtime fact.
 */
import { drawn, transparent, type ComponentSemantic, type SemanticsAdapter } from './types';

const COMPONENTS: Readonly<Record<string, ComponentSemantic>> = {
  SignInButton: drawn('BUTTON', 'Sign in'),
  SignUpButton: drawn('BUTTON', 'Sign up'),
  SignOutButton: drawn('BUTTON', 'Sign out'),
  UserButton: drawn('BUTTON', 'Account menu'),
  OrganizationSwitcher: drawn('FIELD', 'Organization'),
  SignIn: drawn('FORM', 'Sign-in form', { childrenPolicy: 'OPAQUE' }),
  SignUp: drawn('FORM', 'Sign-up form', { childrenPolicy: 'OPAQUE' }),
  CreateOrganization: drawn('FORM', 'Create organization', { childrenPolicy: 'OPAQUE' }),
  OrganizationList: drawn('LIST', 'Organizations', { childrenPolicy: 'OPAQUE' }),
  UserProfile: drawn('REGION', 'Account profile', { childrenPolicy: 'OPAQUE' }),
  OrganizationProfile: drawn('REGION', 'Organization profile', { childrenPolicy: 'OPAQUE' }),
  SignedIn: transparent('SLOT'),
  SignedOut: transparent('SLOT'),
  Show: transparent('SLOT'),
  Protect: transparent('SLOT'),
  ClerkLoaded: transparent('SLOT'),
  ClerkLoading: transparent('SLOT'),
  ClerkProvider: transparent('LIBRARY_PROVIDER'),
};

export const clerkAdapter: SemanticsAdapter = {
  id: 'clerk',
  matches: (specifier) => /^@clerk\/(nextjs|clerk-react|react)(\/.*)?$/.test(specifier),
  semanticOf: (ref) => COMPONENTS[ref.path[ref.path.length - 1] ?? ''],
};
