import * as React from 'react';
import type { EvidenceRef, PageSourceExcerpt } from '@procli/contracts';
import { githubBlobUrl } from '@procli/domain/application-knowledge/page';

import { readLimitations } from './limitation-language';

/**
 * The code behind a claim.
 *
 * The end of the chain this product exists to make walkable: click a thing,
 * see the lines that produced it. Five things about it are load-bearing.
 *
 * Source is text. Every line goes through React's ordinary escaping and
 * nothing here sets markup from a string. The excerpt is repository content,
 * and a viewer that let it become markup would turn every analysed repository
 * into a way to attack the person analysing it.
 *
 * Lines are numbered from where the window opens, not from the evidence. The
 * excerpt deliberately starts above the range so a reader has context;
 * numbering it from the range would put the wrong number beside every line,
 * and a reader checking the file would find the claim in the wrong place.
 *
 * A withheld excerpt says so. Redaction removing key material leaves no text,
 * and a blank panel reads as a blank file rather than as a refusal.
 *
 * No excerpt at all says "not shown", not "no code". For a reader without
 * source permission the list arrives empty, and those are different sentences.
 *
 * And the window says why it is on screen. A code excerpt with no sentence
 * beside it asks the reader to work out what they are looking at, which is the
 * job this product is supposed to be doing for them.
 */
export function SourceExcerpt({
  excerpt,
  reference,
  relevance,
  repository,
  commitSha,
}: {
  excerpt?: PageSourceExcerpt;
  /** The reference this window is for, so a missing excerpt still names a place. */
  reference?: EvidenceRef;
  /** Why these lines matter to the selected element. */
  relevance?: string;
  repository?: string;
  commitSha?: string;
}): React.JSX.Element {
  if (!excerpt) {
    return (
      <div className="pc-source pc-source--absent">
        {relevance ? <p className="pc-source__relevance">{relevance}</p> : null}
        <p className="pc-source__absent">
          {reference?.path
            ? `The source for ${reference.path} is not shown here.`
            : 'Source is not shown here.'}{' '}
          That is a statement about what this view may display, not about whether code exists.
        </p>
      </div>
    );
  }

  const url = githubBlobUrl({
    repository,
    commitSha,
    path: excerpt.path,
    startLine: excerpt.startLine,
    endLine: excerpt.endLine,
  });

  const range =
    excerpt.endLine > excerpt.startLine
      ? `${String(excerpt.startLine)}–${String(excerpt.endLine)}`
      : String(excerpt.startLine);

  const lines = excerpt.text === undefined ? [] : excerpt.text.split('\n');

  return (
    <figure className="pc-source">
      <figcaption className="pc-source__head">
        <span className="pc-source__path">{excerpt.path}</span>
        <span className="pc-source__range">Lines {range}</span>
        {excerpt.language ? (
          <span className="pc-source__language">{excerpt.language}</span>
        ) : null}
        {commitSha ? <span className="pc-source__commit">at {commitSha}</span> : null}
        {url ? (
          <a className="pc-source__link" href={url} rel="noreferrer noopener" target="_blank">
            Open in GitHub
          </a>
        ) : null}
      </figcaption>

      {relevance ? <p className="pc-source__relevance">{relevance}</p> : null}

      {excerpt.text === undefined ? (
        <p className="pc-source__withheld">
          This excerpt was withheld. Source Bearings found something in these lines it will not put on a
          screen, so the range is named and the text is not shown.
        </p>
      ) : (
        <ol className="pc-source__lines" start={excerpt.excerptStartLine}>
          {lines.map((line, index) => {
            const number = excerpt.excerptStartLine + index;
            const withinEvidence = number >= excerpt.startLine && number <= excerpt.endLine;

            return (
              <li
                className={[
                  'pc-source__line',
                  withinEvidence ? 'pc-source__line--evidence' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                key={`${excerpt.evidenceId}-${String(number)}`}
              >
                <span className="pc-source__number" aria-hidden="true">
                  {number}
                </span>
                {/* Repository source, rendered as text by React's own escaping. */}
                <code className="pc-source__code">
                  <span className="pc-source__sr">
                    {`Line ${String(number)}${withinEvidence ? ', part of the cited range' : ''}: `}
                  </span>
                  {line}
                </code>
              </li>
            );
          })}
        </ol>
      )}

      {excerpt.limitationCodes.length > 0 ? (
        <ul className="pc-source__limitations">
          {readLimitations(excerpt.limitationCodes).map((limitation) => (
            <li className="pc-source__limitation" key={limitation.code}>
              {limitation.sentence} <code className="pc-source__code-name">{limitation.code}</code>
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
