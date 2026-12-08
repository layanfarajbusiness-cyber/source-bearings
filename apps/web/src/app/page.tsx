import Image from 'next/image';

import { demoMode } from '../demo-mode';
import { repositoriesPath } from '../features/repository-context/navigation';
import { Brand } from '../shared/ui/Brand';
import '../styles/landing.css';

const views = [
  {
    title: 'Find the route',
    description: 'Browse pages and API handlers by their paths.',
    image: '/media/routes.png',
    alt: 'Route chooser showing five routes in the bundled support desk example',
  },
  {
    title: 'Follow the connection',
    description:
      'See which requests and navigation links the source establishes.',
    image: '/media/connections.png',
    alt: 'Connections from the ticket queue to an API handler and a ticket page',
  },
  {
    title: 'Check the source',
    description: 'Jump from a connection to the line that explains it.',
    image: '/media/source.png',
    alt: 'Source code with the ticket queue fetch call highlighted',
  },
];

export default function HomePage() {
  const local = demoMode();
  const workspaceHref = local ? '/demo' : repositoriesPath();
  const workspaceLabel = local ? 'Open sample workspace' : 'Open workspace';

  return (
    <div className="rc-landing">
      <a className="rc-landing-skip" href="#content">
        Skip to content
      </a>
      <header className="rc-landing-nav rc-landing-frame">
        <Brand />
        <nav aria-label="Main navigation">
          <a href="#how-it-works">How it works</a>
          <a className="rc-landing-button" href={workspaceHref}>
            {workspaceLabel}
            <span aria-hidden="true">↗</span>
          </a>
        </nav>
      </header>

      <main id="content" className="rc-landing-frame">
        <section className="rc-landing-hero">
          <h1>
            See how
            <br />a codebase
            <br />
            fits together.
          </h1>
          <div className="rc-landing-hero-copy">
            <p>
              Source Bearings maps an application from its repository. Trace
              routes, user journeys, and data flows back to the files and lines
              that explain them.
            </p>
            <a className="rc-landing-button" href={workspaceHref}>
              {workspaceLabel}
              <span aria-hidden="true">↗</span>
            </a>
          </div>
        </section>

        <section
          className="rc-landing-gallery"
          id="how-it-works"
          aria-label="How it works"
        >
          {views.map((view) => (
            <article key={view.title}>
              <div className="rc-landing-gallery-image">
                <Image
                  src={view.image}
                  alt={view.alt}
                  fill
                  unoptimized
                  sizes="(max-width: 720px) 100vw, 33vw"
                />
              </div>
              <div className="rc-landing-gallery-copy">
                <h2>{view.title}</h2>
                <p>{view.description}</p>
              </div>
            </article>
          ))}
        </section>

        <section className="rc-landing-end">
          <p>
            Use the workspace to understand unfamiliar code or check what
            changed. Source Bearings reads source statically and marks connections
            it can’t resolve.
          </p>
          <a href={workspaceHref}>
            {local ? (
              <>
                Explore
                <br />
                the sample.
              </>
            ) : (
              <>
                Open the
                <br />
                workspace.
              </>
            )}
            <span aria-hidden="true">↗</span>
          </a>
        </section>
      </main>

      <footer className="rc-landing-footer rc-landing-frame">
        <Brand />
        <span>Source-backed application maps</span>
      </footer>
    </div>
  );
}
