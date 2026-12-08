# Audit Real Repo Evaluation Reason Codes

Use these codes when labeling true/false positives, accepted risk, duplicates, scanner limitations, and follow-up false negatives.

## False Positive Codes

| Code | Meaning |
| --- | --- |
| `FP_AUTH_OR_OWNER_CHECK_IN_WRAPPER` | Safe auth, ownership, tenant, or role checks exist in shared wrappers the detector did not model. |
| `FP_VALIDATION_IN_HELPER` | Runtime validation exists in a helper or schema path the detector did not recognize. |
| `FP_TEST_FIXTURE_EXAMPLE_OR_MOCK` | The finding is in test, fixture, example, mock, demo, seed, or docs-only code. |
| `FP_GENERATED_OR_BUILD_ARTIFACT` | The finding is in generated, vendored, compiled, or other non-source artifact code. |
| `FP_INTENTIONAL_PUBLIC_SURFACE` | The route/action is intentionally public and does not expose private user, tenant, admin, or payment state. |
| `FP_PLACEHOLDER_OR_PUBLIC_VALUE` | A value looked secret or sensitive but is a placeholder, sample, publishable key, public ID, or browser-safe config. |
| `FP_COMPENSATING_CONTROL_OUT_OF_FILE` | Middleware, platform config, API gateway, database policy, or provider controls mitigate the reported risk. |
| `FP_WRONG_LAUNCH_BLOCKING_STATUS` | The issue may exist, but the finding was incorrectly marked as launch-blocking or hard-lane. |
| `FP_WRONG_CONFIDENCE_TOO_HIGH` | The finding overstates certainty and should have been lower-confidence review guidance. |
| `FP_UNCLEAR_OR_WEAK_EVIDENCE` | The evidence is too weak, ambiguous, or incomplete to support the reported finding. |
| `FP_SAFE_DTO_OR_RESPONSE_MAPPER_NOT_RECOGNIZED` | A safe response DTO, allowlist mapper, serializer, or public-response helper was present but not recognized. |
| `FP_P21_PUBLIC_CALLBACK_WITH_SAFE_STATE` | A P21 public callback or installation route has signed state, nonce, same-origin, or equivalent safe boundary context. |

## False Negative Codes

| Code | Meaning |
| --- | --- |
| `FN_UNSUPPORTED_FRAMEWORK_SHAPE` | A real issue was missed because the framework, router, file layout, or handler shape is not modeled. |
| `FN_CROSS_FILE_FLOW_NOT_FOLLOWED` | A real issue was missed because source, sink, auth, validation, or ownership evidence crosses files. |
| `FN_CUSTOM_HELPER_NAME_NOT_MODELED` | A real issue was missed because project-specific helper names hid risky behavior from pattern matching. |
| `FN_DYNAMIC_OR_INDIRECT_SINK` | A real issue was missed because the sink is dynamic, indirect, generated, or hidden behind abstraction. |
| `FN_RULE_NOT_IN_HARD_LANE` | A real launch-blocking issue was detected only as warning/advisory or otherwise omitted from the hard lane. |
| `FN_WRONG_CONFIDENCE_TOO_LOW` | A real issue was detected but confidence was too low to support the needed launch decision. |
| `FN_SAFE_LOOKING_HELPER_HIDES_RISK` | A helper looked safe by name or shape but actually allowed the risky behavior. |
| `FN_MONOREPO_PACKAGE_BOUNDARY_NOT_FOLLOWED` | A real issue was missed because source, sink, or safety context crossed package/workspace boundaries. |

## Accepted Risk Codes

| Code | Meaning |
| --- | --- |
| `ACCEPTED_COMPENSATING_CONTROL` | The finding is real, but compensating controls or deployment context reduce risk. |
| `ACCEPTED_NON_LAUNCH_BLOCKING` | The finding is real but intentionally deferred because it is not launch-blocking for this repo. |

## Duplicate And Limitation Codes

| Code | Meaning |
| --- | --- |
| `DUP_SAME_ROOT_CAUSE` | The finding duplicates another finding with the same root cause and fix path. |
| `LIMITATION_PARSE_OR_SCAN_ERROR` | The result was affected by parser errors, detector errors, missing files, or scan limitations. |
| `LIMITATION_REQUIRES_RUNTIME_CONTEXT` | Static review cannot resolve the result without runtime, database, deployment, or provider context. |
| `LIMITATION_DEPLOYMENT_CONFIG_NOT_AVAILABLE` | Deployment, edge, gateway, proxy, rewrite, header, or environment configuration was not available for review. |
| `LIMITATION_DATABASE_POLICY_NOT_AVAILABLE` | Database policies, row-level security, grants, triggers, or schema constraints were not available for review. |
| `LIMITATION_AUTH_PROVIDER_CONTEXT_NOT_AVAILABLE` | Auth-provider configuration, claims, callbacks, middleware, or hosted-policy context was not available. |
| `LIMITATION_REPO_TOO_LARGE_OR_PARTIAL_SCAN` | The repo was too large, partial, sparse, generated-heavy, or otherwise incomplete for full static review. |
