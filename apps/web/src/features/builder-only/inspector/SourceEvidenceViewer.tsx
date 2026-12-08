'use client';

import * as React from 'react';
import type { PageSourceExcerpt } from '@procli/contracts';

import type { EvidenceEntry } from './evidence-roles';
import { EVIDENCE_ROLE_TITLES, evidenceLocation } from './evidence-roles';
import { SourceExcerpt } from './SourceExcerpt';

/**
 * Every reference behind an element, one window at a time.
 *
 * The panel used to show the first range and list the rest as paths. That
 * answers the easy half of the question: a reader who wants to see the handler
 * is shown the `<button>`, and the handler — which is in another file, and is
 * the thing they actually asked about — is a path they would have to go and
 * find. So this steps through all of them.
 *
 * One window at a time rather than a stack of them. Six code blocks under one
 * element is a file browser, and a file browser is the thing this explicitly
 * is not; the reader came here to understand one thing, and the interface
 * should hold one thing in front of them and let them move.
 *
 * The position is stated — "2 of 6" — and the breadcrumb says which kind of
 * reference this is, because "where this component is defined" and "where its
 * styling comes from" are different questions and a code window on its own
 * cannot tell a reader which one it is answering.
 *
 * Selection is reported outward as well as held, so the chosen reference can
 * live in the URL: a link to a claim is worth much less than a link to the
 * exact lines behind it.
 */
export function SourceEvidenceViewer({
  entries,
  excerpts,
  repository,
  commitSha,
  selectedEvidenceId,
  onSelectEvidence,
}: {
  entries: readonly EvidenceEntry[];
  excerpts?: readonly PageSourceExcerpt[];
  repository?: string;
  commitSha?: string;
  /** Drives the viewer from outside — from the URL, normally. */
  selectedEvidenceId?: string;
  onSelectEvidence?: (evidenceId: string) => void;
}): React.JSX.Element | null {
  const [ownSelected, setOwnSelected] = React.useState<string | undefined>(undefined);
  const controlled = selectedEvidenceId !== undefined;
  const requested = controlled ? selectedEvidenceId : ownSelected;

  if (entries.length === 0) return null;

  // A reference that is no longer on this element falls back to the first
  // rather than showing nothing: a stale link should degrade to the element's
  // own evidence, not to an empty panel.
  const index = Math.max(
    0,
    entries.findIndex((entry) => entry.ref.id === requested),
  );
  const entry = entries[index];
  if (!entry) return null;

  const excerpt = excerpts?.find((candidate) => candidate.evidenceId === entry.ref.id);
  const location = evidenceLocation(entry.ref);

  function select(nextIndex: number): void {
    const next = entries[nextIndex];
    if (!next) return;
    if (!controlled) setOwnSelected(next.ref.id);
    onSelectEvidence?.(next.ref.id);
  }

  return (
    <section className="pc-evidence" aria-label="Source evidence">
      <nav className="pc-evidence__bar" aria-label="Evidence navigation">
        <button
          type="button"
          className="pc-evidence__step"
          onClick={() => select(index - 1)}
          disabled={index === 0}
        >
          Previous reference
        </button>
        <span className="pc-evidence__position" aria-live="polite">
          {`Reference ${String(index + 1)} of ${String(entries.length)}`}
        </span>
        <button
          type="button"
          className="pc-evidence__step"
          onClick={() => select(index + 1)}
          disabled={index === entries.length - 1}
        >
          Next reference
        </button>
      </nav>

      <p className="pc-evidence__crumb">
        <span className="pc-evidence__role">{EVIDENCE_ROLE_TITLES[entry.role]}</span>
        {location ? <span className="pc-evidence__location">{location}</span> : null}
      </p>

      <SourceExcerpt
        excerpt={excerpt}
        reference={entry.ref}
        relevance={entry.relevance}
        repository={repository}
        commitSha={commitSha}
      />

      <div className="pc-evidence__actions">
        <CopyButton label="Copy path" value={location ?? entry.ref.label} />
        <CopyButton label="Copy these lines" value={excerpt?.text} />
      </div>
    </section>
  );
}

/**
 * Copy, with the button absent rather than dead when there is nothing to copy.
 *
 * A control that is present and does nothing teaches a reader that controls
 * here might do nothing, which costs more than the control was worth.
 */
function CopyButton({
  label,
  value,
}: {
  label: string;
  value?: string;
}): React.JSX.Element | null {
  const [copied, setCopied] = React.useState(false);

  // Stepping to another reference re-renders this button with different text
  // to copy. Without the reset it would keep saying "copied" about a path
  // nobody copied, which is a small lie told at exactly the moment the reader
  // is deciding whether to trust what is on their clipboard.
  React.useEffect(() => {
    setCopied(false);
  }, [value]);

  if (value === undefined || value.length === 0) return null;

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value ?? '');
      setCopied(true);
    } catch {
      // Clipboard access is refused in plenty of ordinary situations. The
      // button says nothing happened rather than claiming it worked.
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      className="pc-evidence__copy"
      onClick={() => {
        void copy();
      }}
    >
      {copied ? `${label} — copied` : label}
    </button>
  );
}
