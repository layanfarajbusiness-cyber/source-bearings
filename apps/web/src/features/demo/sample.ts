export const sampleName = 'support-desk';

export const sampleFiles = [
  {
    path: 'package.json',
    content: JSON.stringify({
      name: sampleName,
      dependencies: { next: '15.0.0', react: '18.3.0' },
    }),
  },
  {
    path: 'app/layout.tsx',
    content: `import type { ReactNode } from 'react';

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}`,
  },
  {
    path: 'app/page.tsx',
    content: `import Link from 'next/link';

export default function Home() {
  return (
    <main>
      <h1>Support desk</h1>
      <Link href="/tickets">Browse tickets</Link>
      <Link href="/settings">Settings</Link>
    </main>
  );
}`,
  },
  {
    path: 'app/tickets/page.tsx',
    content: `'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';

export default function TicketQueue() {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    fetch('/api/tickets')
      .then((response) => response.json())
      .then((tickets: unknown[]) => setCount(tickets.length))
      .catch(() => setCount(null));
  }, []);

  return (
    <main>
      <h1>Ticket queue</h1>
      <p>{count === null ? 'Count unavailable' : \`\${count} tickets\`}</p>
      <Link href="/tickets/42">Open ticket #42</Link>
    </main>
  );
}`,
  },
  {
    path: 'app/tickets/[id]/page.tsx',
    content: `import Link from 'next/link';

export default async function Ticket({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main>
      <h1>Ticket {id}</h1>
      <Link href="/tickets">Back to queue</Link>
    </main>
  );
}`,
  },
  {
    path: 'app/settings/page.tsx',
    content: `import Link from 'next/link';

export default function Settings() {
  return (
    <main>
      <h1>Settings</h1>
      <Link href="/">Back to support desk</Link>
    </main>
  );
}`,
  },
  {
    path: 'app/api/tickets/route.ts',
    content: `export async function GET() {
  return Response.json([
    { id: 42, subject: 'Reset a password' },
    { id: 61, subject: 'Update account email' },
  ]);
}`,
  },
];
