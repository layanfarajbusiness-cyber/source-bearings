Procli Quality Engine Contract

1. Contract Purpose

The procli quality command is a project quality review engine.

Its purpose is not to maximize finding volume. Its purpose is to provide useful, trustworthy, prioritized guidance about the real quality risks in a software project.

The engine must behave like a senior reviewer, not a grep wrapper.

It must:

* understand what kind of file it is looking at
* ignore artifacts, reports, baselines, generated files, and fixtures by default
* run rules only where they are valid
* group repeated findings into practical user-facing issues
* explain evidence clearly
* score real project risk fairly
* keep terminal and JSON output controlled
* prove usefulness through Phase 11 real-repo calibration

⸻

2. Core Product Promise

When a user runs:

procli quality

the command must answer:

1. What is the current quality health of this project?
2. What should I fix first?
3. Why does this matter?
4. What evidence supports the finding?
5. Which files are affected?
6. What is the safest improvement direction?
7. Is the report based on real source code, not artifacts or test fixtures?

The command must not overwhelm the user with thousands of raw findings by default.

The default output must be:

* grouped
* capped
* action-first
* evidence-backed
* calm
* practical

⸻

3. Engine Layer Model

The quality engine is organized into layers.

Each layer has a specific responsibility and must not leak responsibility into another layer.

The required layers are:

1. CLI Layer
2. Configuration Layer
3. Discovery Layer
4. File Classification Layer
5. File Eligibility Layer
6. Rule Registry Layer
7. Rule Selection Layer
8. Rule Applicability Layer
9. Rule Execution Layer
10. Finding Normalization Layer
11. Evidence Quality Layer
12. Deduplication Layer
13. Grouping Layer
14. Recommendation Layer
15. Scoring Layer
16. Performance Layer
17. Output Rendering Layer
18. Baseline Layer
19. Calibration Layer
20. Launch Readiness Layer

⸻

4. CLI Layer Contract

The CLI layer handles user intent.

It must parse options and route the command before scanning starts.

4.1 Help behavior

The command:

procli quality --help

must only show help.

It must not:

* discover files
* parse files
* classify files
* run rules
* write reports
* create baselines
* compare baselines
* calculate scores
* modify anything

There must be a regression test proving --help never triggers a scan.

4.2 CLI option contract

The command must support these user-facing options:

--mode quick|standard|deep
--format terminal|json|html|sarif|summary
--json
--summary
--category <category>
--severity critical|warning|info|all
--fail-on critical|warning|info|none
--min-score <number>
--include-raw
--include-raw-findings
--show-evidence
--output <path>
--config <path>
--create-baseline
--use-baseline
--baseline-path <path>
--include-experimental
--include-heuristic
--ci
--quiet
--debug
--help

4.3 CLI safety contract

Invalid or conflicting CLI options must fail safely with a clear error.

Example:

procli quality --critical-only --warning-only

must not produce ambiguous output.

⸻

5. Configuration Layer Contract

The configuration layer merges defaults, config files, and CLI overrides.

The final configuration must be deterministic.

Configuration sources, in priority order:

1. CLI options
2. explicit config file
3. project config
4. default config

The resolved config must include:

* root path
* include patterns
* exclude patterns
* ignored paths
* max file size
* include tests setting
* include generated setting
* enabled rules
* disabled rules
* rule overrides
* category overrides
* severity overrides
* output settings
* baseline settings
* scoring settings
* heuristic and experimental settings

The config layer must not run rules.

⸻

6. Discovery Layer Contract

The discovery layer finds candidate files.

It must:

* walk the project tree
* apply include patterns
* apply exclude patterns
* apply default ignored folders
* skip files that are too large
* skip binary files
* normalize paths
* produce a discovery manifest

The discovery layer must record:

{
  totalFiles: number;
  includedFiles: number;
  skippedFiles: number;
  generatedFiles: number;
  binaryFiles: number;
  tooLargeFiles: number;
  totalLines: number;
  totalNonEmptyLines: number;
}

6.1 Default ignored folders

The following must be ignored by default:

node_modules/**
.git/**
.next/**
.nuxt/**
.svelte-kit/**
.astro/**
dist/**
build/**
out/**
coverage/**
.turbo/**
.vercel/**
.cache/**
public/**
.procli/**
.procli-baselines/**
quality-evaluation/**
reports/**
generated/**

6.2 Artifact exclusion contract

Internal Procli outputs must not be scanned as real project code.

Examples:

.procli/**
.procli-baselines/**
quality-evaluation/**
quality-report.json
baseline.json
phase-11-results/**

These files may exist in the repo, but they must not influence:

* score
* health areas
* top recommendations
* grouped findings
* launch readiness
* default terminal output
* default JSON output

⸻

7. File Classification Layer Contract

Every discovered file must be classified before rules run.

A file must receive a role.

Required file roles:

type QualityFileRole =
  | "productSource"
  | "testSource"
  | "config"
  | "documentation"
  | "fixture"
  | "sample"
  | "benchmark"
  | "generated"
  | "artifact"
  | "report"
  | "baseline"
  | "lockfile"
  | "binary"
  | "unknown";

7.1 Product source

Examples:

src/**/*.ts
src/**/*.tsx
app/**/*.ts
app/**/*.tsx
pages/**/*.ts
pages/**/*.tsx
components/**/*.tsx
lib/**/*.ts
server/**/*.ts
api/**/*.ts

Product source may affect:

* findings
* score
* recommendations
* health areas

7.2 Test source

Examples:

*.test.ts
*.test.tsx
*.spec.ts
*.spec.tsx
tests/**
__tests__/**

Test source may be scanned by testing rules and some maintainability rules, but should not dominate production-code quality scoring.

7.3 Fixture source

Examples:

fixtures/**
tests/fixtures/**
audit-fixtures/**
vulnerable-fixtures/**
messy-fixtures/**

Fixtures are often intentionally bad.

They must not dominate the default user-facing report.

7.4 Documentation

Examples:

*.md
*.mdx
docs/**

Documentation may be checked by documentation-specific rules.

Documentation must not trigger runtime source-code rules.

7.5 Reports and artifacts

Examples:

quality-report.json
sarif.json
baseline.json
phase-11-output.json
.procli/**
.procli-baselines/**
quality-evaluation/**

Reports and artifacts must not be treated as source code.

⸻

8. File Eligibility Layer Contract

File classification decides what a file is.

File eligibility decides whether a file can influence the current scan.

The default eligibility model:

File role	Default scan?	Can affect score?	Can appear in default report?
productSource	yes	yes	yes
testSource	limited	limited	limited
config	yes	yes	yes
documentation	limited	limited	limited
fixture	no	no	no
sample	no by default	no by default	no by default
benchmark	no by default	no	no
generated	no	no	no
artifact	no	no	no
report	no	no	no
baseline	no	no	no
lockfile	only config/dependency rules	limited	limited
binary	no	no	no

A file may be scanned in a dedicated test mode, but the default user-facing quality report must focus on real project source.

⸻

9. Rule Registry Layer Contract

The rule registry is the source of truth for available rules.

Each rule must have:

{
  id: string;
  name: string;
  category: RuleCategory;
  severity: Severity;
  confidence: Confidence;
  maturity: RuleMaturity;
  description: string;
  detect: Function;
}

Required rule categories:

type RuleCategory =
  | "structure"
  | "ui"
  | "state"
  | "api"
  | "typescript"
  | "codeQuality"
  | "performance"
  | "maintainability"
  | "testing"
  | "configuration"
  | "crossFile";

⸻

10. Rule Maturity Layer Contract

Every rule must declare maturity.

Required maturity levels:

type RuleMaturity =
  | "stable"
  | "heuristic"
  | "experimental"
  | "needs-calibration"
  | "beta-excluded";

10.1 Stable

Stable rules may run by default.

They must have:

* low false-positive risk
* clear evidence
* deterministic behavior
* strong tests
* valid file eligibility

10.2 Heuristic

Heuristic rules may run in standard mode only if useful enough.

They must:

* avoid critical severity unless strongly proven
* include clear evidence
* be reviewed in Phase 11 calibration

10.3 Experimental

Experimental rules must not run by default.

They require explicit opt-in.

10.4 Needs calibration

Needs-calibration rules must not influence default beta launch quality.

They require real-repo evidence before promotion.

10.5 Beta-excluded

Beta-excluded rules must not run in beta mode unless explicitly enabled.

⸻

11. Rule Selection Layer Contract

Rule selection decides which rules are eligible for the scan.

Inputs:

* scan mode
* category filter
* severity filter
* config overrides
* enabled rule IDs
* disabled rule IDs
* include heuristic
* include experimental
* maturity gate
* beta selection rules

11.1 Quick mode

Quick mode must prioritize speed and low noise.

It should exclude:

* expensive cross-file rules
* experimental rules
* needs-calibration rules
* beta-excluded rules
* noisy duplicate-pattern rules

11.2 Standard mode

Standard mode is the default.

It must balance:

* trust
* useful coverage
* speed
* low noise

Standard mode may include stable and selected heuristic rules.

11.3 Deep mode

Deep mode may include:

* expensive cross-file rules
* deeper maintainability rules
* more examples
* more diagnostic output
* broader rule coverage

Deep mode may take longer, but performance must still be measured.

⸻

12. Rule Applicability Layer Contract

A rule must not run just because the file text contains a pattern.

A rule may run only if the file is valid for that rule.

Applicability must check:

* file extension
* file role
* category
* scan mode
* maturity
* generated status
* fixture status
* artifact status
* test status
* documentation status
* config status

12.1 Runtime source-code rules

Runtime rules may run only on executable source:

.ts
.tsx
.js
.jsx
.mjs
.cjs

They must not run on:

.json
.md
.mdx
.txt
.snap
.lock
.yaml
.yml
.csv
html reports
generated reports
baselines

12.2 API rules

API rules may run on:

src/**/*.ts
src/**/*.tsx
app/api/**/*.ts
pages/api/**/*.ts
server/**/*.ts
lib/**/*.ts

API rules must not run on:

docs/**
*.md
*.json
reports/**
fixtures/**
.procli/**
quality-evaluation/**

12.3 UI rules

UI rules may run on component source:

*.tsx
*.jsx
components/**
app/**
pages/**

UI rules must not run on:

json reports
markdown docs
fixtures by default
generated files

12.4 TypeScript rules

TypeScript rules may run on:

.ts
.tsx

They must not run on:

.md
.json
.txt
.snap

12.5 Documentation rules

Documentation rules may run on:

.md
.mdx
docs/**

Documentation rules must not report runtime code issues.

12.6 Config rules

Config rules may run on:

package.json
tsconfig.json
eslint.config.*
next.config.*
vite.config.*
vitest.config.*

Config rules must be explicitly designed for config files.

12.7 Cross-file rules

Cross-file rules must run only after file classification and eligibility filtering.

They must not build graphs from:

* artifacts
* baselines
* reports
* generated outputs
* fixtures by default
* markdown
* JSON reports

⸻

13. Rule Execution Layer Contract

Rule execution must be safe.

A rule failure must not crash the scan.

Each rule execution must return:

{
  ok: boolean;
  ruleId: string;
  ruleName: string;
  category: string;
  findings: Finding[];
  error?: string;
  durationMs: number;
}

Execution must record:

* rule duration
* rule error
* finding count
* category
* performance rating

A broken rule should be reported internally and excluded from trusted user-facing output if needed.

⸻

14. Finding Normalization Layer Contract

Raw rule findings must be normalized before scoring or rendering.

A normalized finding must include:

{
  id: string;
  ruleId: string;
  ruleName: string;
  category: string;
  severity: "critical" | "warning" | "info";
  confidence: "confirmed" | "likely" | "possible";
  maturity: "stable" | "heuristic" | "experimental";
  filePath: string;
  startLine?: number;
  endLine?: number;
  startColumn?: number;
  endColumn?: number;
  title: string;
  problem: string;
  evidence: FindingEvidence[];
  whyItMatters: string;
  recommendation: string;
  impactAreas: string[];
  relatedFiles: string[];
  tags: string[];
  dedupeKey: string;
}

Invalid findings must be dropped.

A finding is invalid if it lacks:

* rule ID
* rule name
* file path
* title
* problem

⸻

15. Evidence Quality Layer Contract

A finding is not trustworthy if evidence only says:

src/file.ts:24

Every finding must include trusted evidence.

15.1 Trusted evidence shape

type TrustedFindingEvidence = {
  pattern: string;
  reason: string;
  affectedRole: string;
  recommendation: string;
  location?: {
    filePath?: string;
    line?: number;
    column?: number;
  };
  snippet?: string;
};

15.2 Evidence must answer

Every evidence item should answer:

1. What pattern was detected?
2. Why is it risky?
3. Who is affected?
4. What direction should the fix take?
5. Where was it found?

15.3 Evidence example

Pattern: fetch call found in client component
Reason: no catch handler and no visible error state
Affected role: frontend developer / user experience owner
Recommendation: move data access behind a service boundary or add loading and error handling
Location: src/app/users/page.tsx:24

15.4 Evidence rules

Evidence must be:

* concise
* readable
* specific
* stable
* not verbose
* not raw AST noise
* not huge code dumps

JSON may preserve full evidence.

Terminal must show only the best examples.

⸻

16. Deduplication Layer Contract

Duplicate findings must be merged before grouping and scoring.

Deduplication must consider:

* rule ID
* normalized file path
* line
* column
* title
* problem
* fingerprint
* dedupe key

When duplicates exist, keep the stronger finding.

Strength order:

1. higher severity
2. higher confidence
3. more complete evidence
4. more complete recommendation

Deduplication must preserve:

* evidence
* related files
* impact areas
* tags

⸻

17. Grouping Layer Contract

Grouping is the default output model.

Raw findings are internal evidence.

User-facing output must show grouped issues.

17.1 Group key

Groups should be based on:

* category
* user-facing issue title
* severity
* root cause
* rule family

A group should not be only a raw rule ID dump.

17.2 Group shape

{
  id: string;
  title: string;
  category: string;
  severity: string;
  priority: string;
  relatedFindingCount: number;
  rawFindingIds: string[];
  ruleIds: string[];
  filePaths: string[];
  sampleLocations: string[];
  examples: FindingExample[];
  severityCounts: {
    critical: number;
    warning: number;
    info: number;
  };
}

17.3 Group examples

A group should show two or three examples by default.

It must not show 50 repeated examples.

17.4 Grouping purpose

Grouping must help the user understand:

* the root problem
* affected area
* scale
* best examples
* first recommended action

⸻

18. Recommendation Layer Contract

Recommendations must be action-first.

A recommendation must include:

{
  title: string;
  priority: string;
  category: string;
  action: string;
  why: string;
  examples: string[];
  relatedFindingIds: string[];
}

Recommendations must be based on grouped findings, not raw volume.

The top recommendations must answer:

What should I fix first?

Default terminal should show only the top three recommendations.

⸻

19. Scoring Layer Contract

The score must reflect real project quality risk.

It must not be raw finding count.

19.1 Score inputs

The score should consider:

* grouped issue severity
* confidence
* maturity
* affected real source files
* file role
* category importance
* project size
* repeated root cause
* evidence quality
* whether issue affects runtime, security, reliability, maintainability, UX, or type safety

19.2 Score must not punish

The score must not be destroyed by:

* artifacts
* generated files
* old reports
* baseline files
* JSON outputs
* Markdown documents
* test fixtures
* intentionally bad sample apps
* repeated symptoms from one root cause

19.3 Score behavior

A working complex repo should not receive 0/100 unless there is strong evidence of severe, eligible, real-source problems.

Repeated findings should increase concern, but not linearly destroy the score.

19.4 Score output

The report must include:

{
  overallScore: number;
  grade: "A" | "B" | "C" | "D" | "F";
  subscores: {
    structure: number;
    ui: number;
    state: number;
    api: number;
    typescript: number;
    performance: number;
    maintainability: number;
    testing: number;
    configuration: number;
    crossFile: number;
  };
}

⸻

20. Performance Layer Contract

Performance is part of quality.

The engine must never feel stuck.

20.1 Rule-level timing

Each rule must record:

{
  ruleId: string;
  ruleName: string;
  category: string;
  durationMs: number;
  findingCount: number;
  rating: "fast" | "moderate" | "slow" | "critical";
}

20.2 Scan-level budget

The scan must classify repo size:

type ScanSizeClass =
  | "small"
  | "medium"
  | "large"
  | "extra-large";

The report metadata must include:

{
  scanSizeClass: string;
  scanBudgetMs: number;
  scanBudgetStatus: "within-budget" | "over-budget";
  scanBudgetViolations: array;
  totalDurationMs: number;
  profiledRules: number;
  slowRules: number;
  criticalRules: number;
  slowestRules: array;
}

20.3 Performance gate

The performance gate may fail when:

* total rule duration exceeds budget
* too many rules are slow
* too many rules are critical
* one rule exceeds single-rule budget
* scan duration exceeds repo-size budget

20.4 Slow rule policy

Slow rules must be:

* optimized
* gated behind deep mode
* restricted to eligible files
* moved out of default beta mode
* or marked needs-calibration

⸻

21. Output Rendering Layer Contract

Output must be tailored to user intent.

21.1 Terminal output

Default terminal output must show:

1. Score and grade
2. Short status
3. top three Start Here recommendations
4. key health areas
5. grouped issues
6. two or three examples per group
7. next action

It must not show:

* thousands of raw findings
* massive evidence dumps
* internal object structures
* every repeated occurrence
* noisy diagnostics by default

21.2 Details mode

Details mode may show more information, but it must still be bounded.

21.3 Quiet mode

Quiet mode must be compact and CI-friendly.

21.4 JSON output

Default JSON must be structured:

{
  summary: object;
  topRecommendations: array;
  healthAreas: array;
  groups: array;
  metadata: object;
}

Raw findings must be hidden by default.

Raw findings may appear only with:

procli quality --json --include-raw

or:

procli quality --json --include-raw-findings

21.5 Public JSON stability

Public JSON keys must be contract-tested.

Accidental schema changes are not allowed.

⸻

22. Baseline Layer Contract

Baselines compare the current scan to a saved previous state.

Baseline output must identify:

* new findings
* resolved findings
* unchanged findings
* changed findings

Baseline comparison must be deterministic.

Baseline files must not be scanned as real source.

Baseline folders must be ignored by default.

⸻

23. Calibration Layer Contract

Phase 11 calibration proves usefulness.

A high number of findings does not prove usefulness.

Too many noisy findings reduce trust.

23.1 Required repo types

Phase 11 must cover:

1. own repo
2. clean Next.js app
3. messy SaaS app
4. CLI package
5. component-heavy app
6. monorepo
7. API-heavy app
8. generated-code-heavy repo
9. mature open-source TypeScript repo
10. small beginner project

23.2 Each repo review must capture

{
  repoName: string;
  repoKind: string;
  scanCommand: string;
  scanMode: "quick" | "standard" | "deep";
  scannedFiles: number;
  totalLines: number;
  durationMs: number;
  topFindingsReviewed: Phase11FindingReview[];
  missedIssues: Phase11MissedIssue[];
  notes?: string;
}

23.3 Top finding verdicts

Each top finding must be reviewed as:

true-positive
acceptable-heuristic
false-positive
unclear

23.4 Missed issues

Missed issues must record:

{
  description: string;
  evidence: string;
  severity: "critical" | "warning" | "info";
  suggestedRuleChange?: string;
}

23.5 Calibration metrics

The calibration portfolio must calculate:

* reviewed repos
* required repo kinds covered
* missing repo kinds
* reviewed top findings
* useful findings
* false positives
* unclear findings
* missed issues
* useful rate
* false-positive rate
* unclear rate
* high recall-risk repo count
* repeated calibration patterns

23.6 Beta usefulness gate

Beta usefulness requires:

* at least 10 repo types reviewed
* top 20 findings reviewed per repo
* useful rate at least 75%
* false-positive rate no higher than 20%
* unclear rate no higher than 15%
* high recall-risk repos no higher than 2
* required repo kind coverage
* repeated calibration patterns reviewed

23.7 Calibration change policy

Engine changes should be made only when evidence shows a repeated real-world pattern.

One strange repo must not cause a major rule redesign.

Repeated false positives must trigger:

* stricter eligibility
* better file classification
* rule maturity downgrade
* rule gating
* evidence improvement
* grouping improvement

Repeated missed issues must trigger:

* new rule proposal
* existing rule improvement
* better cross-file model
* better category coverage
* recall risk review

⸻

24. Rule Quality Contract

A rule is launch-ready only if it satisfies all of these:

1. It has a clear purpose.
2. It has a clear category.
3. It has declared maturity.
4. It has file eligibility.
5. It does not run on invalid file types.
6. It produces normalized findings.
7. It produces trusted evidence.
8. It has tests.
9. It does not create excessive noise.
10. It performs within budget.
11. It is included in calibration if heuristic.
12. It is excluded from beta if unstable.

⸻

25. Rule Layer Checklist

Every rule must define or inherit:

{
  id: string;
  name: string;
  category: RuleCategory;
  severity: Severity;
  confidence: Confidence;
  maturity: RuleMaturity;
  allowedExtensions: string[];
  allowedFileRoles: QualityFileRole[];
  excludedFileRoles: QualityFileRole[];
  scanModes: ScanMode[];
  isExpensive?: boolean;
  requiresCrossFileContext?: boolean;
  detect: Function;
}

A rule without eligibility is incomplete.

⸻

26. Category Rule Contracts

26.1 Structure rules

Structure rules check repository organization.

They may detect:

* missing README
* missing .gitignore
* missing package scripts
* missing linter config
* missing formatter config
* build output not ignored
* no test files
* oversized source folder
* conflicting config files

They must not treat artifacts as source structure.

26.2 UI rules

UI rules check frontend component quality.

They may detect:

* oversized components
* direct API calls inside components
* complex JSX logic
* missing loading states
* missing error states
* hardcoded colors
* accessibility risks
* repeated JSX blocks
* unclear component naming

They must run only on UI source files.

26.3 State rules

State rules check state management quality.

They may detect:

* too many local state hooks
* duplicated derived state
* prop mirrored into local state
* stale closure updates
* mutable module state
* async effect without cleanup
* scattered loading/error/data state

They must run only on executable UI source.

26.4 API rules

API rules check data access and backend boundary quality.

They may detect:

* fetch without error handling
* fetch without status check
* missing schema validation
* raw input without validation
* external request without timeout
* business logic inside route handlers
* inconsistent API response shape

They must not run on JSON reports or Markdown docs.

26.5 TypeScript rules

TypeScript rules check type safety.

They may detect:

* explicit any
* unsafe type assertions
* non-null assertions
* suppressed TypeScript errors
* weak generic fallback
* broad record types
* weak union modeling
* public functions missing types

They must run only on TypeScript source files.

26.6 Performance rules

Performance rules check runtime and rendering risks.

They may detect:

* heavy client import should be dynamic
* repeated JSON parsing in render
* repeated date or Intl allocation in render
* missing framework image optimization
* missing cache strategy

They must not run on Markdown examples or JSON reports.

26.7 Maintainability rules

Maintainability rules check complexity and readability.

They may detect:

* overly large source file
* mixed responsibilities
* high branching complexity
* deeply nested logic
* repeated literal blocks
* boolean flag argument pattern

They must avoid generated files and artifacts.

26.8 Testing rules

Testing rules check test quality.

They may detect:

* missing tests
* placeholder tests
* empty test files
* tests without assertions
* skipped tests
* focused tests
* brittle timing tests
* API route without route test

They must distinguish test files from production files.

26.9 Configuration rules

Configuration rules check project setup.

They may detect:

* missing TypeScript config
* weak compiler settings
* missing lint config
* missing env example
* env vars not documented
* conflicting config files

They must run only on configuration-relevant files.

26.10 Cross-file rules

Cross-file rules check relationships across files.

They may detect:

* circular imports
* orphan source files
* component imports API route directly
* client imports server-only code through barrel
* monorepo boundary violation
* duplicate type shape

They must run only on eligible source graphs.

They must be performance-budgeted.

⸻

27. Health Area Contract

The report must summarize health areas.

Required health areas:

Structure
UI
State
API
TypeScript
Performance
Maintainability
Testing
Configuration
Cross-file architecture

Each health area should include:

* score or status
* major issue count
* top contributing groups
* recommended action

⸻

28. Launch Readiness Contract

The quality command is beta-launch ready only when all conditions are true:

1. Artifact folders are ignored by default.
2. JSON reports are not treated as executable source.
3. Markdown docs are not analyzed as runtime code.
4. Fixtures and intentionally bad sample projects do not dominate the default report.
5. Score does not collapse because of raw finding volume.
6. Repeated findings are grouped by root problem.
7. Default terminal output is capped and action-first.
8. Default JSON output is structured and does not dump raw findings.
9. --help shows help and never runs a scan.
10. File classification happens before rule execution.
11. Rule applicability is enforced by file type and role.
12. Every finding has trusted evidence.
13. Rule-level timing exists.
14. Scan-level performance budgets exist.
15. Phase 11 calibration workflow exists.
16. Phase 11 beta evidence gate exists.
17. Full test suite passes.
18. Self-scan produces a sane, explainable result.
19. At least 10 real repo calibration reviews pass the usefulness gate.
20. No known critical UX-noise issue remains open.

⸻

29. Non-Goals

The command does not replace:

* TypeScript compiler
* ESLint
* security scanners
* test coverage tools
* full static analysis platforms
* human code review
* architecture review

The command should complement these tools by producing practical quality guidance.

⸻

30. Brutal Standard

A technically correct finding is still bad if it is not useful.

A useful rule becomes harmful if it runs in the wrong place.

A correct report is still bad if it overwhelms the user.

A score is not trustworthy if it cannot be explained.

A beta engine must earn trust through real calibration evidence.

The quality engine must optimize in this order:

1. Trust
2. Usefulness
3. Prioritization
4. Evidence quality
5. Coverage
6. Finding volume

The product goal is:

Useful, trustworthy, prioritized quality guidance.

Not:

Maximum possible number of findings.