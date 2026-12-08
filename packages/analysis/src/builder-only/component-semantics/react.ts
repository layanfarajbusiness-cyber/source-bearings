/** React's own structural components. None of them draws anything. */
import { transparent, type SemanticsAdapter } from './types';

export const reactAdapter: SemanticsAdapter = {
  id: 'react',
  matches: (specifier) => specifier === 'react',
  semanticOf: (ref) => {
    const leaf = ref.path[ref.path.length - 1];
    switch (leaf) {
      case 'Fragment':
        return transparent('FRAGMENT', 'PROVEN_TRANSPARENT');
      case 'StrictMode':
      case 'Profiler':
        return transparent('STRICT_MODE', 'PROVEN_TRANSPARENT');
      case 'Suspense':
        return transparent('SUSPENSE', 'PROVEN_TRANSPARENT');
      default:
        return undefined;
    }
  },
};
