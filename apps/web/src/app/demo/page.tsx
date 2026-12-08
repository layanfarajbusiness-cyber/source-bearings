import { notFound } from 'next/navigation';

import { demoMode } from '../../demo-mode';
import { DemoExplorer } from '../../features/demo/DemoExplorer';
import { readDemoRoutes } from '../../features/demo/model';
import '../../styles/demo.css';

export const metadata = {
  title: 'Source Bearings | Sample workspace',
  description:
    'Explore a source-backed route map for a bundled Next.js sample.',
};

export default function DemoPage() {
  if (!demoMode()) notFound();
  return <DemoExplorer routes={readDemoRoutes()} />;
}
