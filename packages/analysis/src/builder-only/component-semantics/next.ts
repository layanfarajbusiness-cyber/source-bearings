/** Next.js framework components whose rendered shape is a documented convention. */
import { drawn, transparent, type SemanticsAdapter } from './types';

export const nextAdapter: SemanticsAdapter = {
  id: 'next',
  matches: (specifier) => specifier === 'next' || specifier.startsWith('next/'),
  semanticOf: (ref) => {
    const exportName = ref.path[0];
    switch (ref.specifier) {
      case 'next/link':
        return exportName === 'default' ? drawn('LINK', 'Link') : undefined;
      case 'next/image':
      case 'next/legacy/image':
        return exportName === 'default' ? drawn('IMAGE', 'Image') : undefined;
      case 'next/form':
        return exportName === 'default' ? drawn('FORM', 'Form') : undefined;
      // Script and Head contribute nothing visible; they are skipped the same
      // way `<script>` and `<head>` are, by drawing nothing of their own.
      case 'next/script':
      case 'next/head':
        return transparent('SLOT', 'KNOWN_LIBRARY_TRANSPARENT');
      case 'next-themes':
        return undefined;
      default:
        return undefined;
    }
  },
};
