'use client';

import { useEffect, useRef, useState } from 'react';
import { Brand } from '../../shared/ui/Brand';
import type { DemoRoute } from './model';

function SourceLines({ source, focus }: { source?: string; focus?: number }) {
  const highlightedLine = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    highlightedLine.current?.scrollIntoView({ block: 'nearest' });
  }, [source, focus]);

  if (!source) {
    return (
      <p className="rc-empty">No source excerpt is available for this route.</p>
    );
  }

  return (
    <pre className="rc-code" tabIndex={0} aria-label="Source code">
      {source.split('\n').map((line, index) => (
        <span
          key={index}
          ref={index + 1 === focus ? highlightedLine : undefined}
          className={
            index + 1 === focus ? 'rc-code-line is-highlighted' : 'rc-code-line'
          }
        >
          <span aria-hidden="true">{index + 1}</span>
          <code>{line || ' '}</code>
        </span>
      ))}
    </pre>
  );
}

function RouteConnections({
  route,
  onSelect,
  onSource,
}: {
  route: DemoRoute;
  onSelect: (id: string) => void;
  onSource: (line: number) => void;
}) {
  if (route.connections.length === 0) {
    return (
      <p className="rc-empty">
        No outgoing requests or navigation found in this route.
      </p>
    );
  }

  return (
    <table className="rc-connections">
      <caption className="pc-visually-hidden">
        Outgoing connections for {route.path}
      </caption>
      <thead>
        <tr>
          <th scope="col">Connection</th>
          <th scope="col">Destination</th>
          <th scope="col">Source</th>
        </tr>
      </thead>
      <tbody>
        {route.connections.map((connection) => {
          const { evidence, label, targetId, type } = connection;
          const line = evidence?.startLine;
          return (
            <tr key={connection.id}>
              <td>{type}</td>
              <td>
                {targetId ? (
                  <button
                    type="button"
                    className="rc-control rc-destination"
                    onClick={() => onSelect(targetId)}
                  >
                    <code>{label}</code>
                    <span aria-hidden="true">→</span>
                  </button>
                ) : (
                  <>
                    <code>{label}</code>
                    <span className="rc-unresolved">Unresolved</span>
                  </>
                )}
              </td>
              <td>
                {line ? (
                  <button
                    type="button"
                    className="rc-control rc-source-link"
                    aria-label={`View ${type.toLowerCase()} to ${label} on line ${line}`}
                    onClick={() => onSource(line)}
                  >
                    Line {line}
                    <span aria-hidden="true">↗</span>
                  </button>
                ) : (
                  <span aria-label="No source evidence">—</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function DemoExplorer({ routes }: { routes: readonly DemoRoute[] }) {
  const [selected, setSelected] = useState(
    routes.find((route) => route.path === '/tickets')?.id ?? routes[0]?.id,
  );
  const [line, setLine] = useState<number>();
  const sourceCard = useRef<HTMLElement>(null);
  const current = routes.find((route) => route.id === selected);

  function select(id: string) {
    setSelected(id);
    setLine(undefined);
  }

  function showSource(line?: number) {
    setLine(line);
    sourceCard.current?.focus();
  }

  return (
    <div className="rc-demo">
      <a className="rc-skip" href="#route-detail">
        Skip to route details
      </a>
      <header className="rc-header">
        <Brand />
      </header>
      <main className="rc-main">
        <nav className="rc-card rc-catalogue" aria-label="Sample routes">
          <div className="rc-card-heading">
            <h1>Support desk</h1>
          </div>
          <ul aria-label="Routes">
            {routes.map((route) => (
              <li key={route.id}>
                <button
                  className="rc-control"
                  type="button"
                  aria-pressed={selected === route.id}
                  onClick={() => select(route.id)}
                >
                  <code>{route.path}</code>
                  <span>{route.kind}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="rc-workspace">
          <section
            className="rc-card"
            id="route-detail"
            tabIndex={-1}
            aria-labelledby="rc-route-title"
          >
            {current ? (
              <>
                <header className="rc-card-heading rc-route-heading">
                  <div>
                    <h2 id="rc-route-title">
                      <code>{current.path}</code>
                    </h2>
                    <p>{current.kind === 'API' ? 'API route' : 'Page route'}</p>
                  </div>
                  {current.source && current.evidence?.startLine ? (
                    <button
                      className="rc-control rc-source-link"
                      type="button"
                      onClick={() => showSource(current.evidence?.startLine)}
                    >
                      Jump to declaration <span aria-hidden="true">↓</span>
                    </button>
                  ) : null}
                </header>
                <RouteConnections
                  route={current}
                  onSelect={select}
                  onSource={showSource}
                />
              </>
            ) : (
              <h2 className="rc-empty" id="rc-route-title">
                No routes found
              </h2>
            )}
          </section>

          {current ? (
            <section
              className="rc-card"
              aria-labelledby="rc-source-heading"
              ref={sourceCard}
              tabIndex={-1}
            >
              <header className="rc-card-heading rc-file">
                <h2 id="rc-source-heading">Source</h2>
                <code>{current.file ?? 'File unavailable'}</code>
              </header>
              <SourceLines source={current.source} focus={line} />
            </section>
          ) : null}
        </div>
      </main>
    </div>
  );
}
