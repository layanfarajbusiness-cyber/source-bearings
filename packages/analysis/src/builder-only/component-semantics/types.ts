/**
 * What a component *means* on screen, when its source is not in the snapshot.
 *
 * A package component cannot be opened, but for the libraries modern
 * applications are built from, what it draws is a documented convention:
 * `Dialog.Trigger` is a button, `Tabs.List` is a row of tabs, a context
 * provider draws nothing but its children. Each adapter in this folder states
 * those conventions for one library, as data. The JSX walker asks the
 * registry and never names a library itself — adding MUI or Chakra is a new
 * adapter file, not an edit to the walker.
 */
import type { StaticPageNodeKind } from '@procli/contracts';

/**
 * How sure the registry is that a wrapper draws nothing of its own.
 *
 * `PROVEN_TRANSPARENT`: the language or React itself says so (a fragment,
 * a `createContext` provider). `KNOWN_LIBRARY_TRANSPARENT`: the library's
 * documentation says so. `INFERRED_TRANSPARENT`: only the name suggests it
 * (`SomethingProvider` from an unknown package) — X-ray says so.
 */
export type TransparencyConfidence =
  | 'PROVEN_TRANSPARENT'
  | 'KNOWN_LIBRARY_TRANSPARENT'
  | 'INFERRED_TRANSPARENT';

export type WrapperRole =
  | 'FRAGMENT'
  | 'STRICT_MODE'
  | 'SUSPENSE'
  | 'CONTEXT_PROVIDER'
  | 'LIBRARY_PROVIDER'
  | 'PRIMITIVE_ROOT'
  | 'PORTAL'
  | 'SLOT';

export type ComponentSemantic =
  | {
      readonly visualKind: 'TRANSPARENT';
      readonly role: WrapperRole;
      readonly confidence: TransparencyConfidence;
    }
  | {
      /** One of the renderer's closed set of drawable kinds. */
      readonly visualKind: Exclude<StaticPageNodeKind, 'PAGE' | 'LAYOUT' | 'UNKNOWN'>;
      /**
       * `INLINE`: children are drawn inside it. `OPAQUE`: the library draws
       * its own content, so the node is a bounded box around what was passed.
       */
      readonly childrenPolicy: 'INLINE' | 'OPAQUE';
      /** A short noun for the control, shown in the inspector. */
      readonly label?: string;
      /** Props that, when statically true, make it transparent (Radix `asChild`). */
      readonly transparentWhen?: readonly string[];
    };

/**
 * A package export reached from JSX: the module and the path through it.
 *
 * `import * as Dialog from '@radix-ui/react-dialog'; <Dialog.Root>` and
 * `import { Root } from '@radix-ui/react-dialog'; <Root>` are both
 * `{ specifier: '@radix-ui/react-dialog', path: ['Root'] }`.
 */
export interface PackageComponentRef {
  readonly specifier: string;
  readonly path: readonly string[];
}

export interface SemanticsAdapter {
  readonly id: string;
  /** Which specifiers this adapter speaks for. */
  readonly matches: (specifier: string) => boolean;
  readonly semanticOf: (ref: PackageComponentRef) => ComponentSemantic | undefined;
}

export const transparent = (
  role: WrapperRole,
  confidence: TransparencyConfidence = 'KNOWN_LIBRARY_TRANSPARENT',
): ComponentSemantic => ({ visualKind: 'TRANSPARENT', role, confidence });

export const drawn = (
  visualKind: Exclude<StaticPageNodeKind, 'PAGE' | 'LAYOUT' | 'UNKNOWN'>,
  label?: string,
  options: { childrenPolicy?: 'INLINE' | 'OPAQUE'; transparentWhen?: readonly string[] } = {},
): ComponentSemantic => ({
  visualKind,
  childrenPolicy: options.childrenPolicy ?? 'INLINE',
  label,
  transparentWhen: options.transparentWhen,
});

/** The last segment of a component path, which is what libraries name. */
export function leafOf(ref: PackageComponentRef): string {
  return ref.path[ref.path.length - 1] ?? 'default';
}
