/**
 * External providers, and how much is actually known about each one.
 *
 * This page attracts overstatement more than any other, because the signals are
 * easy to find and mean far less than they appear to.
 *
 * A provider SDK in `package.json` proves the package is installed. It does not
 * prove the provider is configured, called, reachable, or used in production —
 * a dependency left behind by a removed feature looks identical. So SDK presence
 * yields a DECLARED integration and never a used one.
 *
 * An environment variable name proves a configuration key is expected. It does
 * not prove a value is set anywhere, and the value itself is never read, stored
 * or displayed: this module records `STRIPE_SECRET_KEY` as a name and stops.
 *
 * A call in source is the first signal that establishes use, and even then it
 * establishes use *in source* — not that the call runs, succeeds, or points at
 * production. That distinction is carried as the integration's state rather
 * than flattened into a green tick.
 *
 * The states form a ladder, and a provider sits on the highest rung its
 * evidence reaches: DECLARED → CONFIGURED → SOURCE_CALLED. Runtime observation
 * would be a further rung, and is added by the runtime-evidence path rather
 * than inferred here.
 */
import type { CanonicalSystemSubject, SourceEvidenceRef } from '@procli/domain/system-model';

import type { SourceFile } from '../../workspace/extract/shared';
import { fileEvidence } from '../evidence';
import { canonicalKey, normalizeSourcePath, subjectId } from '../identity';

export const INTEGRATION_EXTRACTOR_ID = 'system-model.integrations';
export const INTEGRATION_EXTRACTOR_VERSION = '1.0.0';

export type IntegrationState = 'DECLARED' | 'CONFIGURED' | 'SOURCE_CALLED';

interface ProviderSignature {
  readonly provider: string;
  readonly humanName: string;
  readonly category: string;
  /** npm packages that indicate this provider. */
  readonly packages: readonly string[];
  /** Environment variable name fragments that indicate configuration. */
  readonly envFragments: readonly string[];
}

/**
 * Providers recognised by package and configuration name.
 *
 * Deliberately a list of specific, unambiguous signatures rather than a
 * heuristic. A generic HTTP client tells you nothing about who is on the other
 * end, and inferring "probably Stripe" from an `axios` import and the word
 * `payment` in a filename is precisely the kind of confident guess that makes a
 * system model untrustworthy. A provider not on this list is reported through
 * whatever the fact layer found in source, or not at all.
 */
const PROVIDERS: readonly ProviderSignature[] = [
  { provider: 'stripe', humanName: 'Stripe', category: 'Payment', packages: ['stripe', '@stripe/stripe-js'], envFragments: ['STRIPE_'] },
  { provider: 'supabase', humanName: 'Supabase', category: 'External database', packages: ['@supabase/supabase-js', '@supabase/ssr'], envFragments: ['SUPABASE_'] },
  { provider: 'auth0', humanName: 'Auth0', category: 'Identity', packages: ['@auth0/nextjs-auth0', 'auth0'], envFragments: ['AUTH0_'] },
  { provider: 'clerk', humanName: 'Clerk', category: 'Identity', packages: ['@clerk/nextjs', '@clerk/clerk-sdk-node'], envFragments: ['CLERK_'] },
  { provider: 'nextauth', humanName: 'NextAuth', category: 'Identity', packages: ['next-auth', '@auth/core'], envFragments: ['NEXTAUTH_', 'AUTH_SECRET'] },
  { provider: 'sendgrid', humanName: 'SendGrid', category: 'Email', packages: ['@sendgrid/mail'], envFragments: ['SENDGRID_'] },
  { provider: 'resend', humanName: 'Resend', category: 'Email', packages: ['resend'], envFragments: ['RESEND_'] },
  { provider: 'postmark', humanName: 'Postmark', category: 'Email', packages: ['postmark'], envFragments: ['POSTMARK_'] },
  { provider: 'twilio', humanName: 'Twilio', category: 'Messaging', packages: ['twilio'], envFragments: ['TWILIO_'] },
  { provider: 'aws-s3', humanName: 'Amazon S3', category: 'Storage', packages: ['@aws-sdk/client-s3', 'aws-sdk'], envFragments: ['AWS_ACCESS_KEY', 'AWS_S3', 'S3_BUCKET'] },
  { provider: 'cloudinary', humanName: 'Cloudinary', category: 'Storage', packages: ['cloudinary'], envFragments: ['CLOUDINARY_'] },
  { provider: 'openai', humanName: 'OpenAI', category: 'AI model', packages: ['openai'], envFragments: ['OPENAI_'] },
  { provider: 'anthropic', humanName: 'Anthropic', category: 'AI model', packages: ['@anthropic-ai/sdk'], envFragments: ['ANTHROPIC_'] },
  { provider: 'sentry', humanName: 'Sentry', category: 'Monitoring', packages: ['@sentry/nextjs', '@sentry/node'], envFragments: ['SENTRY_'] },
  { provider: 'posthog', humanName: 'PostHog', category: 'Analytics', packages: ['posthog-js', 'posthog-node'], envFragments: ['POSTHOG_'] },
  { provider: 'algolia', humanName: 'Algolia', category: 'Search', packages: ['algoliasearch'], envFragments: ['ALGOLIA_'] },
  { provider: 'github', humanName: 'GitHub', category: 'Custom partner API', packages: ['@octokit/rest', 'octokit'], envFragments: ['GITHUB_'] },
  { provider: 'slack', humanName: 'Slack', category: 'Messaging', packages: ['@slack/web-api'], envFragments: ['SLACK_'] },
];

export interface IntegrationExtractionInput {
  readonly snapshotId: string;
  readonly files: readonly SourceFile[];
  readonly repositoryId?: string;
  readonly commitSha?: string;
}

export interface IntegrationExtractionResult {
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly limitationCodes: readonly string[];
}

const SOURCE_FILE = /\.(tsx?|jsx?|mjs|cjs|mts|cts|vue|svelte)$/;
const NODE_MODULES = /(^|\/)node_modules\//;
const ENV_REFERENCE = /process\.env\.([A-Z0-9_]+)|process\.env\[['"]([A-Z0-9_]+)['"]\]|import\.meta\.env\.([A-Z0-9_]+)/g;

export function extractIntegrations(
  input: IntegrationExtractionInput,
): IntegrationExtractionResult {
  const installed = installedPackages(input.files);
  const envNames = referencedEnvNames(input.files);
  const imports = importedPackages(input.files);

  const subjects: CanonicalSystemSubject[] = [];

  for (const signature of PROVIDERS) {
    const matchedPackages = signature.packages.filter((name) => installed.has(name));
    const matchedEnv = [...envNames].filter((name) =>
      signature.envFragments.some((fragment) => name.startsWith(fragment) || name === fragment),
    );
    const importedInSource = signature.packages.some((name) => imports.has(name));

    if (matchedPackages.length === 0 && matchedEnv.length === 0) continue;

    const state: IntegrationState = importedInSource
      ? 'SOURCE_CALLED'
      : matchedEnv.length > 0
        ? 'CONFIGURED'
        : 'DECLARED';

    subjects.push(
      integrationSubject({
        ...input,
        signature,
        state,
        matchedPackages,
        matchedEnv,
      }),
    );
  }

  return {
    subjects,
    limitationCodes:
      subjects.length === 0 && installed.size === 0 ? ['NO_MANIFEST_TO_READ_PROVIDERS_FROM'] : [],
  };
}

function integrationSubject(input: {
  snapshotId: string;
  files: readonly SourceFile[];
  repositoryId?: string;
  commitSha?: string;
  signature: ProviderSignature;
  state: IntegrationState;
  matchedPackages: readonly string[];
  matchedEnv: readonly string[];
}): CanonicalSystemSubject {
  const { signature } = input;
  const key = canonicalKey({ subjectType: 'EXTERNAL_INTEGRATION', parts: [signature.provider] });

  const evidence: SourceEvidenceRef[] = [];

  for (const name of input.matchedPackages) {
    evidence.push(
      fileEvidence({
        snapshotId: input.snapshotId,
        path: 'package.json',
        label: `The ${name} package is installed, which indicates ${signature.humanName}`,
        commitSha: input.commitSha,
        repositoryId: input.repositoryId,
        extractorId: INTEGRATION_EXTRACTOR_ID,
        extractorVersion: INTEGRATION_EXTRACTOR_VERSION,
        // An installed package proves availability, never use.
        confidence: 'MEDIUM',
        discriminator: `${signature.provider}:pkg:${name}`,
        limitationCodes: ['SDK_PRESENCE_DOES_NOT_PROVE_USE'],
      }),
    );
  }

  if (input.matchedEnv.length > 0) {
    evidence.push(
      fileEvidence({
        snapshotId: input.snapshotId,
        path: 'source',
        // Names only. The value is never read, and there is nowhere in this
        // model that a secret could be stored even by accident.
        label: `Configuration keys referenced in source: ${input.matchedEnv.join(', ')}`,
        commitSha: input.commitSha,
        repositoryId: input.repositoryId,
        extractorId: INTEGRATION_EXTRACTOR_ID,
        extractorVersion: INTEGRATION_EXTRACTOR_VERSION,
        confidence: 'MEDIUM',
        discriminator: `${signature.provider}:env`,
        limitationCodes: ['CONFIGURATION_KEY_PRESENT_VALUE_UNKNOWN'],
      }),
    );
  }

  const limitations: string[] = [];
  if (input.state === 'DECLARED') limitations.push('SDK_PRESENCE_DOES_NOT_PROVE_USE');
  if (input.state === 'CONFIGURED') limitations.push('CONFIGURED_BUT_NO_SOURCE_CALL_FOUND');
  limitations.push('RUNTIME_USE_NOT_OBSERVED');

  return {
    id: subjectId({
      snapshotId: input.snapshotId,
      subjectType: 'EXTERNAL_INTEGRATION',
      canonicalKey: key,
    }),
    subjectType: 'EXTERNAL_INTEGRATION',
    canonicalKey: key,
    humanName: signature.humanName,
    technicalName: input.matchedPackages.join(', ') || signature.provider,
    purpose: `${signature.category} provider`,
    origin: 'REPOSITORY',
    // Nothing here reaches HIGH. The strongest available signal is a source
    // import, which still leaves production configuration unknown.
    confidence: input.state === 'SOURCE_CALLED' ? 'MEDIUM' : 'LOW',
    lifecycleState: 'EXTERNAL',
    evidence,
    limitationCodes: limitations,
    snapshotId: input.snapshotId,
    extractorId: INTEGRATION_EXTRACTOR_ID,
    extractorVersion: INTEGRATION_EXTRACTOR_VERSION,
    detail: {
      provider: signature.provider,
      category: signature.category,
      integrationState: input.state,
      configured: input.matchedEnv.length > 0,
      // Names, never values.
      configurationKeys: input.matchedEnv.join(', ') || null,
      packages: input.matchedPackages.join(', ') || null,
    },
  };
}

function installedPackages(files: readonly SourceFile[]): Set<string> {
  const installed = new Set<string>();

  for (const file of files) {
    const path = normalizeSourcePath(file.path);
    if (!/(^|\/)package\.json$/.test(path) || NODE_MODULES.test(path)) continue;

    try {
      const parsed = JSON.parse(file.content) as Record<string, unknown>;
      for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
        const entries = parsed[section];
        if (typeof entries !== 'object' || entries === null) continue;
        for (const name of Object.keys(entries as Record<string, unknown>)) installed.add(name);
      }
    } catch {
      // A manifest that will not parse contributes nothing; the dependency
      // extractor is the one that reports the gap.
    }
  }

  return installed;
}

function referencedEnvNames(files: readonly SourceFile[]): Set<string> {
  const names = new Set<string>();

  for (const file of files) {
    const path = normalizeSourcePath(file.path);
    const isEnvExample = /(^|\/)\.env\.(example|sample|template)$/.test(path);

    if (isEnvExample) {
      for (const line of file.content.split(/\r?\n/)) {
        const match = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
        if (match) names.add(match[1]!);
      }
      continue;
    }

    if (!SOURCE_FILE.test(path) || NODE_MODULES.test(path)) continue;

    for (const match of file.content.matchAll(ENV_REFERENCE)) {
      const name = match[1] ?? match[2] ?? match[3];
      if (name) names.add(name);
    }
  }

  return names;
}

function importedPackages(files: readonly SourceFile[]): Set<string> {
  const imported = new Set<string>();
  const specifier = /(?:from\s*|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]/g;

  for (const file of files) {
    const path = normalizeSourcePath(file.path);
    if (!SOURCE_FILE.test(path) || NODE_MODULES.test(path)) continue;

    for (const match of file.content.matchAll(specifier)) {
      const value = match[1];
      if (!value || value.startsWith('.') || value.startsWith('/')) continue;

      const parts = value.split('/');
      imported.add(value.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!);
    }
  }

  return imported;
}
