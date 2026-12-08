/**
 * Radix UI primitives, which shadcn/ui wraps.
 *
 * Radix exposes each widget as a family of parts (`Root`, `Trigger`,
 * `Content`, …). The mapping is by part name within a family, because the
 * same part means the same thing across widgets: a `Trigger` is always the
 * control that opens something, an `Item` in a menu is always a row.
 *
 * `asChild` makes a part render its child instead of its own element, so a
 * part carrying it is transparent and the child draws itself.
 */
import { drawn, leafOf, transparent, type ComponentSemantic, type SemanticsAdapter } from './types';

const AS_CHILD = ['asChild'] as const;

/** Parts that mean the same in every family. */
const COMMON_PARTS: Readonly<Record<string, ComponentSemantic>> = {
  Root: transparent('PRIMITIVE_ROOT'),
  Provider: transparent('LIBRARY_PROVIDER'),
  Portal: transparent('PORTAL'),
  Group: drawn('REGION'),
  Trigger: drawn('BUTTON', 'Trigger', { transparentWhen: AS_CHILD }),
  Close: drawn('BUTTON', 'Close', { transparentWhen: AS_CHILD }),
  Cancel: drawn('BUTTON', 'Cancel', { transparentWhen: AS_CHILD }),
  Action: drawn('BUTTON', 'Action', { transparentWhen: AS_CHILD }),
  Overlay: transparent('SLOT'),
  Content: drawn('REGION', 'Content'),
  Viewport: drawn('REGION'),
  Title: drawn('HEADING', 'Title'),
  Description: drawn('TEXT', 'Description'),
  Label: drawn('TEXT', 'Label'),
  Separator: drawn('REGION', 'Separator'),
  Arrow: transparent('SLOT'),
  Icon: drawn('ICON', 'Icon'),
  Item: drawn('LIST', 'Item'),
  ItemText: drawn('TEXT'),
  ItemIndicator: drawn('ICON', 'Indicator'),
  Indicator: drawn('ICON', 'Indicator'),
  Thumb: drawn('REGION', 'Thumb'),
  Track: drawn('REGION', 'Track'),
  Range: drawn('REGION', 'Range'),
  Image: drawn('IMAGE', 'Image'),
  Fallback: drawn('TEXT', 'Fallback'),
  Link: drawn('LINK', 'Link', { transparentWhen: AS_CHILD }),
  List: drawn('LIST', 'List'),
  Sub: transparent('PRIMITIVE_ROOT'),
  SubTrigger: drawn('BUTTON', 'Submenu'),
  SubContent: drawn('REGION', 'Submenu'),
  Value: drawn('TEXT', 'Value'),
  Scrollbar: transparent('SLOT'),
  Corner: transparent('SLOT'),
};

/** Where a family differs from the common reading, keyed `family/part`. */
const FAMILY_PARTS: Readonly<Record<string, ComponentSemantic>> = {
  'dialog/Content': drawn('DIALOG', 'Dialog'),
  'alert-dialog/Content': drawn('DIALOG', 'Alert dialog'),
  'popover/Content': drawn('DIALOG', 'Popover'),
  'hover-card/Content': drawn('DIALOG', 'Hover card'),
  'tooltip/Content': drawn('DIALOG', 'Tooltip'),
  'dropdown-menu/Content': drawn('LIST', 'Menu'),
  'context-menu/Content': drawn('LIST', 'Menu'),
  'menubar/Content': drawn('LIST', 'Menu'),
  'dropdown-menu/Item': drawn('BUTTON', 'Menu item'),
  'context-menu/Item': drawn('BUTTON', 'Menu item'),
  'menubar/Item': drawn('BUTTON', 'Menu item'),
  'dropdown-menu/CheckboxItem': drawn('FIELD', 'Checkbox item'),
  'dropdown-menu/RadioItem': drawn('FIELD', 'Radio item'),
  'menubar/Root': drawn('LIST', 'Menu bar'),
  'navigation-menu/Root': drawn('REGION', 'Navigation'),
  'navigation-menu/Item': drawn('LIST'),
  'tabs/List': drawn('LIST', 'Tabs'),
  'tabs/Trigger': drawn('BUTTON', 'Tab'),
  'tabs/Content': drawn('REGION', 'Tab panel'),
  'accordion/Root': drawn('LIST', 'Accordion'),
  'accordion/Item': drawn('LIST', 'Accordion item'),
  'accordion/Header': drawn('HEADING', 'Accordion header'),
  'accordion/Trigger': drawn('BUTTON', 'Accordion toggle'),
  'accordion/Content': drawn('REGION', 'Accordion panel'),
  'collapsible/Content': drawn('REGION', 'Collapsible panel'),
  'select/Root': transparent('PRIMITIVE_ROOT'),
  'select/Trigger': drawn('FIELD', 'Select'),
  'select/Content': drawn('LIST', 'Options'),
  'select/Item': drawn('FIELD', 'Option'),
  'checkbox/Root': drawn('FIELD', 'Checkbox'),
  'switch/Root': drawn('FIELD', 'Switch'),
  'radio-group/Root': drawn('FORM', 'Radio group'),
  'radio-group/Item': drawn('FIELD', 'Radio'),
  'slider/Root': drawn('FIELD', 'Slider'),
  'toggle/Root': drawn('BUTTON', 'Toggle'),
  'toggle-group/Root': drawn('LIST', 'Toggle group'),
  'toggle-group/Item': drawn('BUTTON', 'Toggle'),
  'avatar/Root': drawn('IMAGE', 'Avatar'),
  'avatar/Image': drawn('IMAGE', 'Avatar'),
  'avatar/Fallback': drawn('TEXT', 'Avatar initials'),
  'progress/Root': drawn('REGION', 'Progress'),
  'scroll-area/Root': drawn('REGION'),
  'scroll-area/Viewport': drawn('REGION'),
  'label/Root': drawn('TEXT', 'Label'),
  'separator/Root': drawn('REGION', 'Separator'),
  'aspect-ratio/Root': drawn('REGION'),
  'toast/Root': drawn('DIALOG', 'Toast'),
  'toast/Viewport': drawn('LIST', 'Notifications'),
  'form/Root': drawn('FORM', 'Form'),
  'form/Field': drawn('REGION'),
  'form/Control': drawn('FIELD', 'Field'),
  'form/Submit': drawn('BUTTON', 'Submit', { transparentWhen: AS_CHILD }),
  'form/Message': drawn('TEXT', 'Validation message'),
  'visually-hidden/Root': transparent('SLOT'),
  'slot/Slot': transparent('SLOT'),
  'slot/Root': transparent('SLOT'),
  'slot/default': transparent('SLOT'),
  'slot/Slottable': transparent('SLOT'),
  'direction/DirectionProvider': transparent('LIBRARY_PROVIDER'),
  'tooltip/TooltipProvider': transparent('LIBRARY_PROVIDER'),
  'toast/ToastProvider': transparent('LIBRARY_PROVIDER'),
};

/**
 * Radix also exports every part under its full name (`DialogTrigger`,
 * `TabsList`). The part is what follows the family's own prefix.
 */
function partName(family: string, leaf: string): string {
  const prefix = family
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  return leaf.startsWith(prefix) && leaf.length > prefix.length ? leaf.slice(prefix.length) : leaf;
}

function familyOf(specifier: string): string | undefined {
  const match = /^@radix-ui\/react-([a-z-]+)$/.exec(specifier);
  if (match) return match[1];
  // The unified `radix-ui` package: `import { Dialog } from 'radix-ui'`.
  return undefined;
}

export const radixAdapter: SemanticsAdapter = {
  id: 'radix',
  matches: (specifier) => specifier.startsWith('@radix-ui/react-') || specifier === 'radix-ui',
  semanticOf: (ref) => {
    let family = familyOf(ref.specifier);
    let path = ref.path;
    if (!family && ref.specifier === 'radix-ui' && path.length >= 1) {
      // `Dialog.Root` from the unified package: the first segment names the family.
      family = (path[0] ?? '').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
      path = path.slice(1);
    }
    if (!family) return undefined;

    const leaf = path.length === 0 ? 'Root' : leafOf({ specifier: ref.specifier, path });
    const part = leaf === 'default' ? 'Root' : partName(family, leaf);

    return FAMILY_PARTS[`${family}/${part}`] ?? FAMILY_PARTS[`${family}/${leaf}`] ?? COMMON_PARTS[part];
  },
};
