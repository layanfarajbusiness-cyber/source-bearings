import * as React from 'react';

import { RepositoriesShell } from '../../../../widgets/project-header/RepositoriesShell';

export default function RepositoriesLayout({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  return <RepositoriesShell>{children}</RepositoriesShell>;
}
