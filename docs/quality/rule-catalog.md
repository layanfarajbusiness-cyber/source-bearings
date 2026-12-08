# Procli Quality rule catalog

<!--
  GENERATED FILE. DO NOT EDIT BY HAND.
  npm run build:cli && node scripts/quality/generate-rule-catalog.mjs
-->

Every rule in the Quality registry, with the attributes the display-policy
audit asks for. Generated from `packages/quality/src/rules/registry/rule-descriptors.ts`
and `packages/quality/src/rules/registry/display-policy.ts`, so it cannot drift from
what the engine actually does.

Measured columns come from the labelled corpus in
`tests/quality/display-policy/`. A rule the corpus does not cover says so
rather than being given a number it has not earned.

## Totals

- Rules: **166**
- Display tier: route-detail 96, repository-health 56, chart 8, off 6
- Scope: route 108, repository 56, shared-service 2
- Declared confidence: likely 139, confirmed 21, possible 6
- Maturity: stable 113, heuristic 53
- Detection: regex/heuristic 166
- Auto-fix: never 162, suggest-only 4
- Buyer-visible: **4**
- Acceptance-blocking: **0** (Procli Audit is authoritative for anything that blocks a release)

## Rule families

Rules that detect the same underlying problem. Findings within a family
collapse to the primary before rendering, per element. `co-fired` means two
or more members were observed producing visible findings on the same
single-problem file in the corpus; `declared` means the members read the
same signal but the corpus case did not trip both thresholds, so collapse is
a no-op there rather than a proven deduplication.

| Family | Primary | Members | Evidence | Observed co-firing |
| --- | --- | --- | --- | --- |
| any-typing | E-001 | C-010, E-001 | co-fired | C-010, E-001 |
| api-error-handling | D-001 | D-001, D-014 | declared | — |
| data-access-in-view | D-008 | B-002, D-008 | co-fired | B-002, D-008 |
| excessive-nesting | M-006 | C-007, M-006, U-012 | co-fired | C-007, M-006, U-012 |
| hardcoded-colors | U-009 | B-005, U-009 | declared | U-009 |
| inline-styles | U-010 | B-006, U-010 | declared | B-006 |
| missing-error-state | U-015 | B-008, U-015 | declared | — |
| missing-loading-state | U-014 | B-007, U-014 | co-fired | B-007, U-014 |
| oversized-unit | M-001 | C-005, B-001, M-001 | declared | B-001 |
| repeated-markup | U-011 | B-014, U-011 | declared | — |
| server-client-boundary | B-012 | B-012, B-013, X-006, X-901 | co-fired | B-012, X-006, X-901 |
| ts-strictness | G-001 | G-001, E-006, E-007, E-008 | declared | — |
| ts-suppression | E-015 | C-011, E-014, E-015 | co-fired | C-011, E-014, E-015 |
| tsconfig-inheritance | G-013 | G-013, X-013 | declared | — |
| validation-boundary | D-006 | D-006, D-007 | co-fired | D-006, D-007 |

## Rules

### structure (15)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A-001 | Missing README | low | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| A-002 | Missing .gitignore | low | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| A-003 | Environment variables not documented | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| A-004 | Missing env example | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| A-005 | Missing package scripts | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| A-006 | Missing linter config | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| A-007 | Missing formatter config | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| A-008 | Build output not ignored | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| A-009 | No test files | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| A-010 | Flat source structure | low | likely | heuristic | regex/heuristic, cross-file | repository | repository-health | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| A-011 | Inconsistent file naming | low | likely | heuristic | regex/heuristic, cross-file | repository | repository-health | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| A-012 | Oversized source directory | medium | likely | heuristic | regex/heuristic, cross-file | repository | repository-health | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| A-013 | Empty important folders | low | likely | heuristic | regex/heuristic, cross-file | repository | repository-health | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| A-014 | Conflicting config files | medium | likely | heuristic | regex/heuristic, cross-file | repository | repository-health | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| A-015 | Missing license for public package | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |

### ui/components (34)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B-001 | Oversized components | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | oversized-unit | yes | yes | never | merge into oversized-unit primary |
| B-002 | Direct API call in components | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | data-access-in-view | yes | yes | never | merge into data-access-in-view primary |
| B-003 | Complex JSX logic | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| B-004 | Hardcoded user-facing string | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| B-005 | Hardcoded colors | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | hardcoded-colors | yes | yes | never | merge into hardcoded-colors primary |
| B-006 | Excessive inline styles | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | inline-styles | yes | yes | never | merge into inline-styles primary |
| B-007 | Missing loading state | medium | likely | stable | regex/heuristic | route | route-detail | no | no | measured 50% precision (1TP/1FP) | missing-loading-state | yes | yes | never | merge into missing-loading-state primary |
| B-008 | Missing error state | medium | likely | stable | regex/heuristic | route | route-detail | no | yes | measured 100% precision (1TP/0FP) | missing-error-state | yes | yes | never | merge into missing-error-state primary |
| B-009 | Too many visual sections | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| B-010 | Inconsistent export style | low | likely | heuristic | regex/heuristic, cross-file | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| B-011 | Unnecessary client component | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| B-012 | Server code in client component | high | confirmed | stable | regex/heuristic | route | chart | yes | no | measured 100% precision (2TP/0FP) | server-client-boundary | yes | yes | never | keep |
| B-013 | Browser code in server component | high | confirmed | stable | regex/heuristic | route | chart | yes | no | measured 100% precision (1TP/0FP) | server-client-boundary | yes | yes | never | merge into server-client-boundary primary |
| B-014 | Repeated JSX blocks | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | repeated-markup | yes | yes | never | merge into repeated-markup primary |
| B-015 | Accessibility risk elements | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| B-016 | Unclear component naming | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| B-017 | Layout and business behavior mixed | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| B-018 | Repeated prop patterns | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| U-001 | Button is missing accessible label | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| U-002 | Image is missing alt text | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| U-003 | Anchor is missing href | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| U-004 | Clickable div should be semantic button | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| U-005 | Input is missing accessible label | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| U-006 | Form button is missing explicit type | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| U-007 | Heading hierarchy is unclear | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| U-008 | Fixed pixel layout harms responsiveness | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| U-009 | Hardcoded color style bypasses design tokens | medium | likely | stable | regex/heuristic | route | route-detail | no | no | measured 100% precision (1TP/0FP) | hardcoded-colors | yes | yes | never | keep |
| U-010 | Excessive inline style object | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | inline-styles | yes | yes | never | keep |
| U-011 | Repeated className string should be extracted | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | repeated-markup | yes | yes | never | keep |
| U-012 | JSX structure is deeply nested | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | excessive-nesting | yes | yes | never | merge into excessive-nesting primary |
| U-013 | Component contains too many JSX elements | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| U-014 | Async UI is missing loading or empty state | medium | likely | stable | regex/heuristic | route | route-detail | no | no | measured 67% precision (2TP/1FP) | missing-loading-state | yes | yes | never | keep |
| U-015 | Data-loading UI is missing error handling | medium | likely | stable | regex/heuristic | route | route-detail | no | yes | measured 100% precision (1TP/0FP) | missing-error-state | yes | yes | never | keep |
| U-016 | Mapped JSX element is missing key | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |

### state (12)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R-013 | Prop drilling | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| R-014 | Duplicate state | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| R-015 | Derived state stored | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| R-016 | Direct state mutation | high | likely | stable | regex/heuristic | route | chart | yes | no | measured 100% precision (1TP/0FP) | — | yes | yes | never | keep |
| R-017 | Global store for local data | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| R-018 | Local state for shared data | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| R-019 | State update after unmount | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| R-020 | Multiple sources of truth | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| R-021 | Unclear state naming | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| R-022 | Complex state without reducer | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| R-023 | Too many useState calls | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| R-024 | Scattered state reset logic | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |

### api (15)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D-001 | Fetch/axios without error handling | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | api-error-handling | yes | yes | never | keep |
| D-002 | Fetch without status check | medium | likely | stable | regex/heuristic | route | route-detail | no | yes | measured 100% precision (1TP/0FP) | — | yes | yes | never | keep |
| D-003 | API response not normalized | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| D-004 | Business logic in route handler | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| D-005 | Route handler too many jobs | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| D-006 | Raw input without validation boundary | high | likely | stable | regex/heuristic | route | chart | yes | no | measured 100% precision (2TP/0FP) | validation-boundary | yes | yes | never | keep |
| D-007 | Missing schema validation | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | validation-boundary | yes | yes | never | merge into validation-boundary primary |
| D-008 | Database call inside UI | high | likely | stable | regex/heuristic | route | chart | yes | no | measured 100% precision (2TP/0FP) | data-access-in-view | yes | yes | never | keep |
| D-009 | Inconsistent API response shape | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| D-010 | External request without timeout | medium | likely | heuristic | regex/heuristic | route | route-detail | no | yes | measured 100% precision (1TP/0FP) | — | yes | yes | never | keep |
| D-011 | Unclear mutation method handling | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| D-012 | Repeated API client logic | medium | likely | heuristic | regex/heuristic, cross-file | repository | repository-health | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| D-013 | Duplicated data transformation | medium | likely | heuristic | regex/heuristic, cross-file | repository | repository-health | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| D-014 | Inconsistent API error handling | medium | likely | heuristic | regex/heuristic, cross-file | repository | repository-health | no | no | medium (heuristic, unmeasured) | api-error-handling | yes | yes | never | merge into api-error-handling primary |
| D-015 | Unclear API result | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |

### typescript (18)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E-001 | Explicit any | medium | confirmed | stable | regex/heuristic | route | route-detail | no | no | measured 100% precision (1TP/0FP) | any-typing | yes | yes | never | keep |
| E-002 | Unknown without narrowing | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| E-003 | Type assertion without validation | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| E-004 | API response without types | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| E-005 | Duplicate inline type shapes | low | likely | heuristic | regex/heuristic, cross-file | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| E-006 | Strict mode disabled | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | ts-strictness | yes | yes | never | merge into ts-strictness primary |
| E-007 | noImplicitAny disabled | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | ts-strictness | yes | yes | never | merge into ts-strictness primary |
| E-008 | strictNullChecks disabled | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | ts-strictness | yes | yes | never | merge into ts-strictness primary |
| E-009 | Excessive optional chaining | low | possible | heuristic | regex/heuristic | route | off | no | no | high (declared possible) | — | no | no | never | optional (off by default) |
| E-010 | Non-null assertion | medium | confirmed | stable | regex/heuristic | route | route-detail | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| E-011 | Type-only import not used | low | confirmed | stable | regex/heuristic | route | route-detail | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| E-012 | Unsafe generic fallback | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| E-013 | Public function missing types | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| E-014 | Suppressed TypeScript errors | medium | confirmed | stable | regex/heuristic | route | route-detail | no | no | low (declared confirmed, unmeasured) | ts-suppression | yes | yes | never | merge into ts-suppression primary |
| E-015 | ts-ignore without reason | medium | confirmed | stable | regex/heuristic | route | route-detail | no | no | measured 100% precision (1TP/0FP) | ts-suppression | yes | yes | never | keep |
| E-016 | Types mixed into implementations | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| E-017 | Broad record types | low | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| E-018 | Weak union modelling | low | possible | heuristic | regex/heuristic | route | off | no | no | high (declared possible) | — | no | no | never | optional (off by default) |

### code quality (13)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C-001 | TODO and FIXME comments | low | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | suggest-only | keep |
| C-002 | Commented-out code | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | suggest-only | keep |
| C-003 | Console logging in source files | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | suggest-only | keep |
| C-004 | Debugger statement | high | likely | stable | regex/heuristic, cross-file | route | chart | yes | no | measured 100% precision (1TP/0FP) | — | yes | yes | suggest-only | keep |
| C-005 | Oversized component | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | oversized-unit | yes | yes | never | merge into oversized-unit primary |
| C-006 | Function with too many lines | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| C-007 | Deeply nested control flow | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | excessive-nesting | yes | yes | never | merge into excessive-nesting primary |
| C-008 | Too many React hooks | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| C-009 | useEffect without dependency array | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| C-010 | Inline any usage | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | any-typing | yes | yes | never | merge into any-typing primary |
| C-011 | TypeScript suppression comment | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | ts-suppression | yes | yes | never | merge into ts-suppression primary |
| C-012 | Duplicate string literals | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| C-013 | Magic numbers in logic | medium | likely | stable | regex/heuristic, cross-file | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |

### configuration (10)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| G-001 | Loose TypeScript strict mode / tsconfig extends inheritance | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | ts-strictness | yes | yes | never | keep |
| G-002 | TypeScript allowJs is enabled | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| G-003 | skipLibCheck disabled | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| G-004 | Missing tsconfig for TypeScript project | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| G-005 | Next.js reactStrictMode disabled | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| G-006 | Invalid JSON configuration | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| G-007 | Package validation scripts missing | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| G-008 | Wildcard or latest dependency version | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| G-009 | Package name missing | medium | confirmed | stable | regex/heuristic, cross-file | repository | repository-health | no | no | low (declared confirmed, unmeasured) | — | yes | yes | never | keep |
| G-013 | Monorepo workspace tsconfig inheritance | medium | likely | heuristic | regex/heuristic, cross-file | repository | repository-health | no | no | medium (heuristic, unmeasured) | tsconfig-inheritance | yes | yes | never | keep |

### cross-file (15)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| X-001 | Duplicate component definitions | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-002 | Duplicate utility functions | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-003 | Cycle circular import chain | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-004 | Orphan source file | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-005 | Component imports API route directly | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-006 | Client imports server-only code through barrel | high | likely | stable | regex/heuristic, cross-file | shared-service | chart | yes | no | measured 100% precision (1TP/0FP) | server-client-boundary | yes | yes | never | merge into server-client-boundary primary |
| X-007 | Feature layer imports app layer | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-008 | Duplicate validation schemas across API routes | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-009 | Inconsistent environment variable access | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-010 | Monorepo package boundary violation | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-011 | Client code calls internal API route directly | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-012 | Duplicate type shape across files | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-013 | Monorepo workspace tsconfig does not extend root config | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | tsconfig-inheritance | yes | yes | never | merge into tsconfig-inheritance primary |
| X-014 | Feature imports another feature's internals | medium | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| X-901 | Client barrel exposes server-only code | high | likely | stable | regex/heuristic, cross-file | shared-service | chart | yes | no | medium (declared likely, unmeasured) | server-client-boundary | yes | yes | never | merge into server-client-boundary primary |

### maintainability (10)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-001 | Overly large source file | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | oversized-unit | yes | yes | never | keep |
| M-002 | Too many exports in one module | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| M-003 | Too many imports in one file | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| M-004 | Mixed responsibilities in one component | medium | likely | heuristic | regex/heuristic | route | route-detail | no | no | medium (heuristic, unmeasured) | — | yes | yes | never | keep |
| M-005 | High branching complexity | medium | possible | heuristic | regex/heuristic | route | off | no | no | high (declared possible) | — | no | no | never | optional (off by default) |
| M-006 | Deeply nested logic | medium | possible | heuristic | regex/heuristic | route | off | no | no | measured 50% precision (1TP/1FP) | excessive-nesting | no | no | never | optional (off by default) |
| M-007 | Long parameter list | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| M-008 | Repeated literal blocks | medium | possible | heuristic | regex/heuristic | route | off | no | no | high (declared possible) | — | no | no | never | optional (off by default) |
| M-009 | Boolean flag argument pattern | medium | possible | heuristic | regex/heuristic | route | off | no | no | high (declared possible) | — | no | no | never | optional (off by default) |
| M-010 | Barrel file exports too much | medium | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |

### performance (12)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P-001 | Client component fetches data in effect | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-002 | Sequential awaits could run in parallel | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-003 | Unbounded list rendering | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-004 | Array index used as React key | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-005 | Heavy computation inside render | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-006 | Inline object or function props in large list | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-007 | Image tag misses framework optimization | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-008 | Heavy client import could be dynamic | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-009 | Server fetch lacks cache strategy | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-010 | Repeated Date or Intl allocation in render | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-011 | Repeated JSON parsing in render | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| P-901 | Heavy local UI components should be dynamically imported | low | likely | stable | regex/heuristic | route | route-detail | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |

### testing (12)

| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-001 | Missing test coverage | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-002 | Placeholder test | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-003 | Empty test file | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-004 | Test without assertions | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-005 | Skipped test | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-006 | Focused test | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-007 | Snapshot only test | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-008 | Excessive mocking in test file | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-009 | Brittle timing based test | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-010 | Missing error path test | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-011 | API route without route test | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |
| T-012 | Package json missing test script | low | likely | stable | regex/heuristic, cross-file | repository | repository-health | no | no | medium (declared likely, unmeasured) | — | yes | yes | never | keep |

## Column meanings

- **Impact / Conf. / Maturity / Detection** — as the registry declares them.
- **Scope** — where a finding can meaningfully be attributed. `repository`
  rules are project-wide facts with no route attribution at all.
- **Tier** — where findings render. `chart` is drawn on the route flowchart;
  `route-detail` is the route's finding list; `repository-health` is the
  project health view; `off` is detected and reported but not surfaced.
- **Runtime** — whether the finding describes something the running
  application does differently, as opposed to something a maintainer would
  rather read differently. This is the bar for chart visibility.
- **Buyer** — whether a non-engineer is shown the consequence.
- **FP risk** — measured where the corpus covers the rule, declared
  otherwise, and the cell says which.
- **Default / Scores** — whether the rule runs by default and whether it
  moves the engineering health score.
- **Recommendation** — `keep`, `merge into <family> primary` (kept and still
  detecting; its finding collapses into the primary before rendering), or
  `optional (off by default)`.

No rule is acceptance-blocking. Procli Audit remains authoritative for
security findings and for anything that blocks a release; a Quality
observation never holds up an acceptance decision.

Nothing in this catalog removes a rule or deletes a finding. Every rule
still runs, every finding still reaches the JSON report, the technical
views and engine history. `Tier` and `Default` govern attention, not
existence.
