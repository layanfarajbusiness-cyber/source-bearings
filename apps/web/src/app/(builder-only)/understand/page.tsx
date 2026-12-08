import { redirect } from 'next/navigation';

import { repositoriesPath } from '../../../features/repository-context/navigation';

/** `/understand` on its own is the repository list. */
export default function UnderstandHomePage(): never {
  redirect(repositoriesPath());
}
