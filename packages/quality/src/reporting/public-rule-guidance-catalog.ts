import type { PublicFindingExplanationConfidence } from "./public-finding-explanation";

const TEST_UNMOUNT_AND_RAPID_DEPENDENCY_LABEL = "Test unmount and rapid dependency changes.";
const DO_NOT_MEMOIZE_WITH_MISSING_MESSAGE = "Do not memoize with missing dependencies.";
const FALSEPOSITIVEGUIDANCE_TEXT = "falsePositiveGuidance";
const RECOMMENDEDFIX_TEXT = "recommendedFix";
const EXPECTEDRESULT_TEXT = "expectedResult";
const WHYITMATTERS_TEXT = "whyItMatters";
const SAFEFIXORDER_TEXT = "safeFixOrder";
const CONFIDENCE_FIELD = "confidence";

export type PublicRuleGuidanceInput = {
  ruleId?: string;
  title?: string;
  category?: string;
};

export type PublicRuleGuidance = {
  problem: string;
  whyItMatters: string;
  recommendedFix: string;
  safeFixOrder: string[];
  doNotDo: string[];
  falsePositiveGuidance: string;
  expectedResult: string;
  confidence: PublicFindingExplanationConfidence;
};

const DEFAULT_GUIDANCE: PublicRuleGuidance = {
  problem:
    "This quality rule found code or project structure that may increase maintenance, review, or regression risk.",
  whyItMatters:
    "Unclear ownership, weak contracts, missing validation, or incomplete project structure can make future changes slower and riskier.",
  recommendedFix:
    "Use the reported file examples to identify the concrete rule violation, make the smallest behavior-preserving correction, and rerun procli quality on the same path.",
  safeFixOrder: [
    "Open the first reported example and confirm the rule applies.",
    "Make one focused correction without changing unrelated behavior.",
    "Rerun procli quality on the same path before fixing the next example.",
  ],
  doNotDo: [
    "Do not suppress the rule before confirming the evidence is inaccurate.",
    "Do not combine unrelated cleanup with behavior changes.",
  ],
  falsePositiveGuidance:
    "Treat this as a false positive only when the rule evidence does not match the file type, framework convention, or actual code behavior.",
  expectedResult:
    "The finding count should decrease after the root cause is fixed and the scan is rerun.",
  confidence: "medium",
};

const RULE_GUIDANCE: Record<string, PublicRuleGuidance> = {
  "X-001": {
    "problem": "Similar or duplicate component definitions appear across files.",
    [WHYITMATTERS_TEXT]: "Duplicate components increase maintenance cost because behavior, styling, and fixes can drift between copies.",
    [RECOMMENDEDFIX_TEXT]: "Consolidate the duplicate components into one shared component or extract the repeated JSX and behavior into a reusable primitive.",
    [SAFEFIXORDER_TEXT]: [
        "Compare the duplicated components.",
        "Extract the common behavior or markup first.",
        "Keep intentional differences as props or small wrappers."
    ],
    "doNotDo": [
        "Do not merge components blindly if their behavior differs.",
        "Do not create a shared component with vague props that hides different responsibilities."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the components are intentionally separate variants with different ownership or behavior.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after duplicate component definitions are consolidated or clearly separated.",
    [CONFIDENCE_FIELD]: "medium"
},

  "X-002": {
    "problem": "Similar utility functions appear in multiple places.",
    [WHYITMATTERS_TEXT]: "Duplicate utilities create inconsistent behavior and make bug fixes easy to apply in one copy but miss in another.",
    [RECOMMENDEDFIX_TEXT]: "Move the shared behavior into one well-named utility, or keep separate implementations only when their behavior intentionally differs.",
    [SAFEFIXORDER_TEXT]: [
        "Compare the duplicate utilities and confirm behavior is equivalent.",
        "Extract the shared utility into the correct package or folder.",
        "Update callers and run tests around each call site."
    ],
    "doNotDo": [
        "Do not centralize unrelated helpers just because they look similar.",
        "Do not change behavior while deduplicating."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the functions intentionally differ by domain, runtime boundary, or package ownership.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after duplicate utilities are consolidated or intentionally separated.",
    [CONFIDENCE_FIELD]: "medium"
},

  "X-003": {
    "problem": "A circular import chain exists between files.",
    [WHYITMATTERS_TEXT]: "Circular imports can cause unstable initialization order, hidden runtime bugs, and fragile architecture boundaries.",
    [RECOMMENDEDFIX_TEXT]: "Break the cycle by extracting shared types, constants, or helpers into a lower-level module, or reversing the dependency direction.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the smallest cycle path.",
        "Extract dependency-free shared code first.",
        "Rerun tests and the quality scan after breaking the cycle."
    ],
    "doNotDo": [
        "Do not patch cycles by adding more barrel exports.",
        "Do not move behavior across layers without checking ownership."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the cycle is type-only and the runtime build proves it cannot affect execution.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the import graph no longer contains the cycle.",
    [CONFIDENCE_FIELD]: "high"
},

  "X-005": {
    "problem": "A component imports an API route directly.",
    [WHYITMATTERS_TEXT]: "Direct route imports blur client/server boundaries and can pull server-only logic into UI code.",
    [RECOMMENDEDFIX_TEXT]: "Move shared logic into a safe service module and have both the route and component depend on that shared boundary, or call the route through the intended client API path.",
    [SAFEFIXORDER_TEXT]: [
        "Identify what the component needs from the route.",
        "Extract shared logic out of the route handler.",
        "Update the component to use a safe client boundary."
    ],
    "doNotDo": [
        "Do not import route handlers into components.",
        "Do not move server-only code into client-safe modules."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the import is type-only and cannot include runtime route code.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the component no longer imports the API route directly.",
    [CONFIDENCE_FIELD]: "high"
},

  "X-006": {
    "problem": "Client code imports server-only code through a barrel file.",
    [WHYITMATTERS_TEXT]: "Barrel files can hide server-only dependencies and accidentally leak them into client bundles.",
    [RECOMMENDEDFIX_TEXT]: "Split client-safe exports from server-only exports, then update imports to use the correct boundary.",
    [SAFEFIXORDER_TEXT]: [
        "Find the barrel export path.",
        "Separate server-only exports into a server-only entrypoint.",
        "Update client imports to use only client-safe modules."
    ],
    "doNotDo": [
        "Do not keep mixed client/server exports in one barrel.",
        "Do not rely on tree-shaking to protect server-only code."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the import is guaranteed type-only and the build strips it from runtime output.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the barrel no longer exposes server-only code to client imports.",
    [CONFIDENCE_FIELD]: "high"
},

  "X-007": {
    "problem": "A feature layer imports from an app layer.",
    [WHYITMATTERS_TEXT]: "Feature-to-app imports invert architecture ownership and make features harder to reuse or test independently.",
    [RECOMMENDEDFIX_TEXT]: "Move shared code to a lower-level shared, domain, or feature-owned module, then make the app layer depend on the feature instead.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the app-layer dependency.",
        "Move reusable code out of the app layer.",
        "Update imports so dependency direction points upward only from app to feature."
    ],
    "doNotDo": [
        "Do not make feature modules depend on routes, pages, or app composition files.",
        "Do not solve this by duplicating app-layer code."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the project intentionally defines app as a shared infrastructure layer and documents that convention.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the feature no longer imports from the app layer.",
    [CONFIDENCE_FIELD]: "high"
},

  "X-008": {
    "problem": "Duplicate validation schemas appear across files.",
    [WHYITMATTERS_TEXT]: "Duplicated schemas can drift, causing different validation behavior for the same data shape.",
    [RECOMMENDEDFIX_TEXT]: "Move the shared schema into one named validation module and reuse it at each boundary that validates the same shape.",
    [SAFEFIXORDER_TEXT]: [
        "Compare the schemas and confirm they represent the same data contract.",
        "Extract the shared schema without changing validation rules.",
        "Update callers and run validation tests."
    ],
    "doNotDo": [
        "Do not merge schemas that represent different contexts.",
        "Do not weaken validation while deduplicating."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the schemas intentionally differ by boundary, version, or trust level.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after duplicate validation schemas are shared or intentionally separated.",
    [CONFIDENCE_FIELD]: "medium"
},

  "X-009": {
    "problem": "Environment variables are accessed inconsistently across the codebase.",
    [WHYITMATTERS_TEXT]: "Scattered environment access makes configuration validation, defaults, and deployment behavior harder to control.",
    [RECOMMENDEDFIX_TEXT]: "Centralize environment variable access through a typed config module or validated environment helper.",
    [SAFEFIXORDER_TEXT]: [
        "List direct environment variable reads.",
        "Create or update one validated config access point.",
        "Replace scattered reads with the shared config helper."
    ],
    "doNotDo": [
        "Do not read process.env directly across many files.",
        "Do not centralize secrets into client-accessible modules."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if each access is intentionally boundary-specific and documented.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after environment access uses a consistent validated path.",
    [CONFIDENCE_FIELD]: "high"
},

  "X-010": {
    "problem": "A monorepo package boundary appears to be violated.",
    [WHYITMATTERS_TEXT]: "Boundary violations make packages harder to version, test, publish, and reason about independently.",
    [RECOMMENDEDFIX_TEXT]: "Replace direct internal imports with the package public API, or move shared code into a dependency that both packages can own safely.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the violating import path.",
        "Check the intended package public API.",
        "Expose a safe public export or move shared code to the right package."
    ],
    "doNotDo": [
        "Do not import private source paths across package boundaries.",
        "Do not create circular package dependencies."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the monorepo intentionally allows that boundary and documents it.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the package dependency uses the approved public boundary.",
    [CONFIDENCE_FIELD]: "high"
},

  "X-011": {
    "problem": "Code fetches an internal API directly when a safer internal call path may exist.",
    [WHYITMATTERS_TEXT]: "Direct internal fetches can add unnecessary latency, duplicate serialization, and blur server/client responsibilities.",
    [RECOMMENDEDFIX_TEXT]: "Use a shared service function for same-process server logic, or keep fetch only when crossing a real network/runtime boundary.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm whether the caller and callee run in the same runtime.",
        "Extract shared server logic if they do.",
        "Keep HTTP fetch only for true boundary crossing."
    ],
    "doNotDo": [
        "Do not replace external API calls with internal service calls.",
        "Do not move server-only services into client code."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the fetch intentionally crosses a deployment, network, or runtime boundary.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after internal calls use the correct service or boundary path.",
    [CONFIDENCE_FIELD]: "medium"
},

  "X-012": {
    "problem": "Duplicate type shapes appear across files.",
    [WHYITMATTERS_TEXT]: "Duplicated type shapes can drift and make API, DTO, and domain contracts inconsistent.",
    [RECOMMENDEDFIX_TEXT]: "Extract the shared type only when the shapes represent the same contract. Keep them separate when they represent different layers or ownership.",
    [SAFEFIXORDER_TEXT]: [
        "Compare the duplicated fields and owning layer.",
        "Extract a shared type for the same contract.",
        "Keep API DTO and domain models separate when their meaning differs."
    ],
    "doNotDo": [
        "Do not force unrelated types into one shared type.",
        "Do not merge DTOs and domain models just because their fields currently match."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive when duplicate shapes intentionally represent different boundaries such as API DTO, persistence model, and domain model.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or be accepted as intentional after duplicate type ownership is clarified.",
    [CONFIDENCE_FIELD]: "medium"
},

  "X-013": {
    "problem": "Monorepo TypeScript configuration inheritance appears inconsistent.",
    [WHYITMATTERS_TEXT]: "Inconsistent tsconfig inheritance causes packages to compile under different assumptions and hides type-safety gaps.",
    [RECOMMENDEDFIX_TEXT]: "Make package tsconfig files extend the intended shared base configuration, then document package-specific overrides.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the base tsconfig expected for the monorepo.",
        "Update package tsconfig extends paths.",
        "Run typecheck across affected packages."
    ],
    "doNotDo": [
        "Do not copy compiler options into each package without a shared base.",
        "Do not weaken package settings to avoid fixing type errors."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if a package intentionally uses a different TypeScript profile and documents why.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after package tsconfig inheritance is consistent.",
    [CONFIDENCE_FIELD]: "high"
},

  "X-901": {
    "problem": "A client barrel appears to expose server-only code.",
    [WHYITMATTERS_TEXT]: "Client barrels that expose server-only modules can leak unsafe imports into browser bundles and create build/runtime failures.",
    [RECOMMENDEDFIX_TEXT]: "Split the barrel into client-safe and server-only entrypoints, and update imports to use the correct entrypoint.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the server-only export exposed by the barrel.",
        "Move it to a server-only barrel or direct server import path.",
        "Update client imports to the client-safe barrel."
    ],
    "doNotDo": [
        "Do not mix server and client exports in one public barrel.",
        "Do not assume consumers will avoid the unsafe export."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the export is type-only and cannot appear in runtime client code.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after client barrels expose only client-safe code.",
    [CONFIDENCE_FIELD]: "high"
},

  "U-001": {
    "problem": "A button is missing an accessible label.",
    [WHYITMATTERS_TEXT]: "Buttons without accessible names are difficult or impossible for screen reader users to understand.",
    [RECOMMENDEDFIX_TEXT]: "Add visible text, aria-label, or aria-labelledby so the button has a clear accessible name.",
    [SAFEFIXORDER_TEXT]: [
        "Prefer visible button text when possible.",
        "Use aria-label only for icon-only buttons.",
        "Verify the label describes the actual button action."
    ],
    "doNotDo": [
        "Do not use vague labels like button or click here.",
        "Do not hide the only meaningful label from assistive technology."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the button already receives a valid accessible name through a component abstraction the scanner cannot see.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the button has a clear accessible name.",
    [CONFIDENCE_FIELD]: "high"
},

  "U-002": {
    "problem": "An image is missing alt text.",
    [WHYITMATTERS_TEXT]: "Images without alt text can block screen reader users from understanding meaningful visual content.",
    [RECOMMENDEDFIX_TEXT]: "Add meaningful alt text for informative images, or use an empty alt attribute only for decorative images.",
    [SAFEFIXORDER_TEXT]: [
        "Decide whether the image is informative or decorative.",
        "Add descriptive alt text for informative images.",
        "Use alt=\"\" only when the image is truly decorative."
    ],
    "doNotDo": [
        "Do not leave alt missing.",
        "Do not write alt text that only says image or photo."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the image component injects alt text through a wrapper the scanner cannot resolve.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the image has correct alt handling.",
    [CONFIDENCE_FIELD]: "high"
},

  "U-003": {
    "problem": "An anchor element is missing href.",
    [WHYITMATTERS_TEXT]: "Anchors without href behave inconsistently and are usually the wrong semantic element for an action.",
    [RECOMMENDEDFIX_TEXT]: "Use href for real navigation. If the element performs an action, replace it with a button.",
    [SAFEFIXORDER_TEXT]: [
        "Decide whether the element navigates or performs an action.",
        "Add a valid href for navigation.",
        "Use a semantic button for actions."
    ],
    "doNotDo": [
        "Do not use anchors as buttons.",
        "Do not use href=\"#\" as a fake fix."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if a routing component injects href safely and consistently.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the element uses correct link or button semantics.",
    [CONFIDENCE_FIELD]: "high"
},

  "U-004": {
    "problem": "A clickable div is being used instead of a semantic button or link.",
    [WHYITMATTERS_TEXT]: "Clickable divs often miss keyboard support, focus behavior, and assistive technology semantics.",
    [RECOMMENDEDFIX_TEXT]: "Replace the clickable div with a button for actions or an anchor/link for navigation.",
    [SAFEFIXORDER_TEXT]: [
        "Identify whether the interaction is an action or navigation.",
        "Replace the div with the correct semantic element.",
        "Verify keyboard and focus behavior."
    ],
    "doNotDo": [
        "Do not add only onKeyDown and role as a first-choice fix.",
        "Do not keep non-semantic clickable containers when button or link works."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the component abstraction renders a semantic element at runtime.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the interaction uses the correct semantic element.",
    [CONFIDENCE_FIELD]: "high"
},

  "U-005": {
    "problem": "An input is missing an accessible label.",
    [WHYITMATTERS_TEXT]: "Unlabelled inputs make forms difficult for screen reader users and increase user input errors.",
    [RECOMMENDEDFIX_TEXT]: "Connect the input to a visible label using htmlFor/id, aria-label, or aria-labelledby where appropriate.",
    [SAFEFIXORDER_TEXT]: [
        "Prefer a visible label connected with htmlFor and id.",
        "Use aria-label only when a visible label is not appropriate.",
        "Verify the label clearly describes the expected input."
    ],
    "doNotDo": [
        "Do not rely only on placeholder text as the label.",
        "Do not use vague labels that do not describe the field."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if a form component wrapper injects a valid accessible label.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the input has a valid accessible label.",
    [CONFIDENCE_FIELD]: "high"
},

  "U-006": {
    "problem": "A form button is missing an explicit type.",
    [WHYITMATTERS_TEXT]: "Buttons inside forms default to submit, which can trigger accidental form submissions.",
    [RECOMMENDEDFIX_TEXT]: "Add type=\"button\", type=\"submit\", or type=\"reset\" based on the intended behavior.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the button behavior.",
        "Add the correct explicit type.",
        "Test the form interaction."
    ],
    "doNotDo": [
        "Do not rely on browser defaults.",
        "Do not set type=\"button\" on real submit buttons."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if a button component wrapper always injects the correct type.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the form button has an explicit type.",
    [CONFIDENCE_FIELD]: "high"
},

  "U-007": {
    "problem": "Heading hierarchy appears unclear.",
    [WHYITMATTERS_TEXT]: "Poor heading hierarchy makes pages harder to scan and can confuse screen reader navigation.",
    [RECOMMENDEDFIX_TEXT]: "Use headings in a logical order that reflects the page structure, without skipping levels unnecessarily.",
    [SAFEFIXORDER_TEXT]: [
        "Review the page or component heading outline.",
        "Choose heading levels based on structure, not visual size.",
        "Use styling classes for appearance instead of wrong heading levels."
    ],
    "doNotDo": [
        "Do not use headings only for font size.",
        "Do not skip levels without a structural reason."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the component is rendered inside a parent that provides the missing heading context.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after heading levels follow a clear structure.",
    [CONFIDENCE_FIELD]: "medium"
},

  "U-008": {
    "problem": "Fixed pixel layout may harm responsiveness.",
    [WHYITMATTERS_TEXT]: "Rigid pixel dimensions can break layouts on small screens, large screens, zoomed views, or translated content.",
    [RECOMMENDEDFIX_TEXT]: "Replace rigid dimensions with responsive layout primitives, relative units, constraints, or design-system spacing.",
    [SAFEFIXORDER_TEXT]: [
        "Find the fixed width or height causing layout risk.",
        "Replace it with responsive sizing where possible.",
        "Check the component at multiple viewport sizes."
    ],
    "doNotDo": [
        "Do not remove constraints blindly.",
        "Do not replace every pixel value if it is a safe border, icon, or small decoration."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the fixed size is intentionally constrained and safe across target devices.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after layout sizing is responsive.",
    [CONFIDENCE_FIELD]: "medium"
},

  "U-009": {
    "problem": "A hardcoded color style bypasses design tokens.",
    [WHYITMATTERS_TEXT]: "Hardcoded colors make theming, dark mode, accessibility contrast, and design consistency harder to maintain.",
    [RECOMMENDEDFIX_TEXT]: "Replace hardcoded colors with design tokens, CSS variables, theme values, or approved utility classes.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the intended semantic color.",
        "Map it to an existing token or theme value.",
        "Verify contrast and theme behavior."
    ],
    "doNotDo": [
        "Do not create one-off colors without design approval.",
        "Do not replace semantic tokens with arbitrary hex values."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the color is intentionally fixed, such as a brand asset, and documented.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the color uses the project design-token path.",
    [CONFIDENCE_FIELD]: "medium"
},

  "U-010": {
    "problem": "A JSX element uses an excessive inline style object.",
    [WHYITMATTERS_TEXT]: "Large inline style objects make components harder to read, reuse, theme, and optimize.",
    [RECOMMENDEDFIX_TEXT]: "Move repeated or complex style objects into a class, CSS module, styled component, theme token, or small named style helper.",
    [SAFEFIXORDER_TEXT]: [
        "Identify whether the style is static or dynamic.",
        "Move static styles out of JSX first.",
        "Keep only truly dynamic values inline."
    ],
    "doNotDo": [
        "Do not move dynamic logic into unclear global CSS.",
        "Do not create style abstractions that hide simple intent."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the inline style is small, dynamic, and clearer than an abstraction.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after JSX style complexity is reduced.",
    [CONFIDENCE_FIELD]: "medium"
},

  "U-011": {
    "problem": "A repeated className string should be extracted.",
    [WHYITMATTERS_TEXT]: "Repeated class strings are easy to update inconsistently and make styling intent harder to maintain.",
    [RECOMMENDEDFIX_TEXT]: "Extract the repeated class string into a named constant, variant helper, component, or design-system pattern.",
    [SAFEFIXORDER_TEXT]: [
        "Find the repeated className string.",
        "Extract it with a name that explains the style purpose.",
        "Update all repeated uses without changing behavior."
    ],
    "doNotDo": [
        "Do not extract a class string used only once.",
        "Do not create vague names like commonClasses."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if repetition is minimal and extraction would reduce clarity.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the repeated class pattern has one clear source of truth.",
    [CONFIDENCE_FIELD]: "medium"
},

  "U-012": {
    "problem": "JSX structure is deeply nested.",
    [WHYITMATTERS_TEXT]: "Deep JSX nesting makes UI structure harder to review, test, and safely change.",
    [RECOMMENDEDFIX_TEXT]: "Extract nested sections into named child components or helper render functions with clear responsibilities.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the deepest visual section.",
        "Extract a pure presentational child component first.",
        "Run UI or component tests after extraction."
    ],
    "doNotDo": [
        "Do not rewrite UI behavior while flattening JSX.",
        "Do not create anonymous helper functions that hide structure."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the nesting is required by a small, stable, framework-specific structure.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after JSX depth is reduced.",
    [CONFIDENCE_FIELD]: "medium"
},

  "U-013": {
    "problem": "A component contains too many JSX elements.",
    [WHYITMATTERS_TEXT]: "Large render trees often indicate mixed responsibilities and make UI changes harder to review.",
    [RECOMMENDEDFIX_TEXT]: "Split the component into smaller named sections, presentational components, or reusable UI primitives.",
    [SAFEFIXORDER_TEXT]: [
        "Group JSX by visual sections.",
        "Extract static or presentational sections first.",
        "Run render and interaction tests after each extraction."
    ],
    "doNotDo": [
        "Do not split purely by line count.",
        "Do not move stateful behavior until presentational extraction is stable."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the component is generated or intentionally static markup.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after the component render tree is smaller and clearer.",
    [CONFIDENCE_FIELD]: "medium"
},

  "U-015": {
    "problem": "Data-loading UI is missing error handling.",
    [WHYITMATTERS_TEXT]: "Without an error state, users may see a broken or empty interface when loading fails.",
    [RECOMMENDEDFIX_TEXT]: "Add an explicit error state with a useful message, retry path, or fallback behavior.",
    [SAFEFIXORDER_TEXT]: [
        "Find the data-loading branch.",
        "Add a user-visible error state.",
        "Test success, loading, empty, and error paths."
    ],
    "doNotDo": [
        "Do not show a permanent spinner after failure.",
        "Do not expose raw internal error details to users."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if a parent boundary reliably handles and displays this error state.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after failed loading has a clear UI path.",
    [CONFIDENCE_FIELD]: "high"
},

  "U-016": {
    "problem": "A mapped JSX element is missing a stable key.",
    [WHYITMATTERS_TEXT]: "Missing or unstable keys can cause incorrect React reconciliation, UI glitches, and state being attached to the wrong item.",
    [RECOMMENDEDFIX_TEXT]: "Add a stable key based on item identity, such as an id or stable slug. Use array index only for truly static lists.",
    [SAFEFIXORDER_TEXT]: [
        "Find the mapped collection.",
        "Choose a stable identity field.",
        "Add the key to the top-level element returned by the map."
    ],
    "doNotDo": [
        "Do not use Math.random() as a key.",
        "Do not use array index for dynamic, sortable, insertable, or removable lists."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the mapped output is not React JSX or the key is injected by a wrapper component.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after each mapped JSX element has a stable key.",
    [CONFIDENCE_FIELD]: "high"
},

  "T-002": {
    "problem": "A test appears to be a placeholder instead of validating real behavior.",
    [WHYITMATTERS_TEXT]: "Placeholder tests create false confidence because the test suite passes without protecting any real behavior.",
    [RECOMMENDEDFIX_TEXT]: "Replace the placeholder with a meaningful test that exercises exported behavior, user-visible behavior, or an important failure path.",
    [SAFEFIXORDER_TEXT]: [
        "Identify what the test file is supposed to protect.",
        "Replace placeholder assertions with real behavior assertions.",
        "Run the test command and confirm the test fails if the behavior breaks."
    ],
    "doNotDo": [
        "Do not keep expect(true).toBe(true) or similar smoke-only assertions.",
        "Do not add empty tests just to satisfy coverage."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the test is intentionally a temporary scaffold and is excluded from quality gates.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the test validates real behavior.",
    [CONFIDENCE_FIELD]: "high"
},

  "T-003": {
    "problem": "A test file is empty or has no meaningful test content.",
    [WHYITMATTERS_TEXT]: "Empty test files make the project look more tested than it is and can confuse future contributors.",
    [RECOMMENDEDFIX_TEXT]: "Add meaningful tests for the related production behavior or remove the empty test file if it is not needed.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the production file or behavior the test should cover.",
        "Add at least one meaningful assertion.",
        "Run the test command to confirm the file is discovered and useful."
    ],
    "doNotDo": [
        "Do not leave empty describe blocks.",
        "Do not add fake assertions only to make the file non-empty."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the file is generated or intentionally ignored by the test runner.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the test file contains useful executable tests or is removed.",
    [CONFIDENCE_FIELD]: "high"
},

  "T-004": {
    "problem": "A test exists but does not appear to assert behavior.",
    [WHYITMATTERS_TEXT]: "Tests without assertions may execute code but still miss broken behavior.",
    [RECOMMENDEDFIX_TEXT]: "Add assertions that verify the expected output, state change, rendered UI, error path, or side effect.",
    [SAFEFIXORDER_TEXT]: [
        "Find the behavior the test exercises.",
        "Add one clear assertion for the expected result.",
        "Confirm the test fails when the behavior is intentionally broken."
    ],
    "doNotDo": [
        "Do not rely only on code execution as proof.",
        "Do not assert implementation details when behavior can be asserted."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the test runner uses assertion-less checks intentionally, such as snapshot or compile-only tests, and that is documented.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the test includes meaningful assertions.",
    [CONFIDENCE_FIELD]: "high"
},

  "T-005": {
    "problem": "A test is skipped.",
    [WHYITMATTERS_TEXT]: "Skipped tests can hide broken behavior while the test suite still reports success.",
    [RECOMMENDEDFIX_TEXT]: "Unskip the test and fix the underlying issue, or remove the test if it is obsolete.",
    [SAFEFIXORDER_TEXT]: [
        "Read why the test was skipped.",
        "Run the skipped test locally.",
        "Fix the behavior or update the test, then unskip it."
    ],
    "doNotDo": [
        "Do not leave skipped tests without a tracked reason.",
        "Do not replace skipped tests with weaker tests."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the test is intentionally skipped for a documented external dependency or environment limitation.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the test is unskipped or deliberately removed.",
    [CONFIDENCE_FIELD]: "high"
},

  "T-006": {
    "problem": "A focused test is committed.",
    [WHYITMATTERS_TEXT]: "Focused tests can cause the runner to execute only one test or suite, hiding failures elsewhere.",
    [RECOMMENDEDFIX_TEXT]: "Remove .only or equivalent focus markers and run the full test suite.",
    [SAFEFIXORDER_TEXT]: [
        "Find the focused test marker.",
        "Remove the focus marker.",
        "Run the full test command to confirm all tests execute."
    ],
    "doNotDo": [
        "Do not commit test.only, describe.only, fit, or fdescribe.",
        "Do not assume CI will catch focused tests automatically."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the focus marker appears in documentation or a non-executed example file.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after focused test markers are removed.",
    [CONFIDENCE_FIELD]: "high"
},

  "T-007": {
    "problem": "A test appears to rely only on snapshots.",
    [WHYITMATTERS_TEXT]: "Snapshot-only tests can approve broad output changes without proving important behavior or accessibility still works.",
    [RECOMMENDEDFIX_TEXT]: "Keep snapshots only where useful, but add explicit assertions for the important behavior, content, state, or interaction.",
    [SAFEFIXORDER_TEXT]: [
        "Identify what the snapshot is meant to protect.",
        "Add targeted assertions beside the snapshot.",
        "Review or update snapshots only after behavior assertions pass."
    ],
    "doNotDo": [
        "Do not rely on snapshots as the only proof of correctness.",
        "Do not update snapshots blindly."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the snapshot is intentionally the product contract and is reviewed strictly.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the test includes explicit behavior assertions.",
    [CONFIDENCE_FIELD]: "medium"
},

  "T-008": {
    "problem": "A test file appears to use excessive mocking.",
    [WHYITMATTERS_TEXT]: "Over-mocking can make tests pass against fake behavior while real integration paths break.",
    [RECOMMENDEDFIX_TEXT]: "Reduce mocks to true external boundaries and test real behavior or integration paths where practical.",
    [SAFEFIXORDER_TEXT]: [
        "List what is mocked.",
        "Keep mocks only for external systems or slow/unstable dependencies.",
        "Replace internal mocks with real collaborators or focused integration tests."
    ],
    "doNotDo": [
        "Do not mock the unit under test.",
        "Do not mock every internal dependency by default."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the test intentionally isolates a narrow unit and integration coverage exists elsewhere.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after unnecessary mocks are removed.",
    [CONFIDENCE_FIELD]: "medium"
},

  "T-009": {
    "problem": "A test appears to depend on brittle timing.",
    [WHYITMATTERS_TEXT]: "Timing-based tests are flaky because they depend on machine speed, event timing, or arbitrary delays.",
    [RECOMMENDEDFIX_TEXT]: "Replace fixed sleeps or timeouts with deterministic waits, fake timers, explicit events, or observable state changes.",
    [SAFEFIXORDER_TEXT]: [
        "Find the delay or timing dependency.",
        "Replace it with a deterministic wait condition.",
        "Run the test repeatedly to confirm stability."
    ],
    "doNotDo": [
        "Do not increase timeout values as the main fix.",
        "Do not use arbitrary sleeps when a state or event can be awaited."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the timing is the actual behavior under test and fake timers or deterministic controls are used.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the test no longer relies on arbitrary timing.",
    [CONFIDENCE_FIELD]: "high"
},

  "T-010": {
    "problem": "Production code has error behavior but matching tests do not cover the error path.",
    [WHYITMATTERS_TEXT]: "Happy-path-only tests miss failures that users and operators are likely to encounter in production.",
    [RECOMMENDEDFIX_TEXT]: "Add a focused test for the expected error path, thrown error, rejected promise, invalid input, or fallback behavior.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the production error path.",
        "Add a test that triggers the error deliberately.",
        "Assert the expected error, fallback, or user-facing response."
    ],
    "doNotDo": [
        "Do not only test the success path.",
        "Do not assert that any error occurs without checking the intended behavior."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the error path is unreachable or already covered by a broader integration test.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the related test covers the error behavior.",
    [CONFIDENCE_FIELD]: "medium"
},

  "T-011": {
    "problem": "An API route does not appear to have a matching route-level test.",
    [WHYITMATTERS_TEXT]: "Untested routes can break request parsing, response shape, status handling, or validation without detection.",
    [RECOMMENDEDFIX_TEXT]: "Add a route-level test that covers the main success response and at least one important failure or validation path.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the route handler and expected request shape.",
        "Add a test for the success response.",
        "Add a validation, error, or unauthorized-path test where relevant."
    ],
    "doNotDo": [
        "Do not only test helper functions while leaving the route boundary untested.",
        "Do not skip status code and response-shape assertions."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the route is fully covered by an end-to-end or integration test that exercises the real route boundary.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the API route has matching route-level coverage.",
    [CONFIDENCE_FIELD]: "medium"
},

  "S-001": {
    "problem": "The project is missing a README file.",
    [WHYITMATTERS_TEXT]: "Without a README, contributors lack a clear entry point for setup, validation, ownership, and project purpose.",
    [RECOMMENDEDFIX_TEXT]: "Add a root README.md that explains the project purpose, setup commands, development commands, validation commands, and main folders.",
    [SAFEFIXORDER_TEXT]: [
        "Document the project purpose first.",
        "Add install, dev, test, check, and build commands that actually exist.",
        "Run the documented commands to verify they are accurate."
    ],
    "doNotDo": [
        "Do not add a generic README that does not match the project.",
        "Do not document commands that are not available."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if equivalent root-level documentation intentionally replaces README.md.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after a useful README file exists.",
    [CONFIDENCE_FIELD]: "high"
},

  "S-002": {
    "problem": "The README file exists but appears empty or not useful.",
    [WHYITMATTERS_TEXT]: "An empty README gives false confidence while still leaving contributors without setup and validation guidance.",
    [RECOMMENDEDFIX_TEXT]: "Fill the README with useful project purpose, setup, commands, environment notes, and source structure information.",
    [SAFEFIXORDER_TEXT]: [
        "Add the project purpose and main commands.",
        "Add setup and environment notes.",
        "Verify the documented commands work."
    ],
    "doNotDo": [
        "Do not add placeholder text only to satisfy the rule.",
        "Do not leave setup steps vague."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the README intentionally redirects to complete documentation in another root-level file.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the README contains useful project documentation.",
    [CONFIDENCE_FIELD]: "high"
},

  "S-003": {
    "problem": "The project is missing package.json.",
    [WHYITMATTERS_TEXT]: "Without package.json, JavaScript and TypeScript tooling cannot reliably expose scripts, dependencies, package metadata, or validation commands.",
    [RECOMMENDEDFIX_TEXT]: "Add a package.json with stable project metadata and the actual dev, build, test, typecheck, lint, or check scripts used by the project.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm this folder is intended to be a package root.",
        "Add package metadata and only real scripts.",
        "Run the package manager validation command."
    ],
    "doNotDo": [
        "Do not add fake scripts that do nothing.",
        "Do not create package.json in a folder that is not meant to be a package root."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the scanned path is not a package root and is intentionally managed by a parent workspace.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after package.json exists in the expected project root.",
    [CONFIDENCE_FIELD]: "high"
},

  "S-004": {
    "problem": "The project source directory structure is missing or unclear.",
    [WHYITMATTERS_TEXT]: "Unclear source layout makes ownership, imports, tests, and future refactoring harder to manage.",
    [RECOMMENDEDFIX_TEXT]: "Create or document the intended source directory structure, usually with a clear src, app, pages, packages, or equivalent project convention.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the framework or package layout convention.",
        "Create the missing source folder only if the project needs it.",
        "Move files in small steps and update imports."
    ],
    "doNotDo": [
        "Do not move files blindly just to create a conventional folder.",
        "Do not mix unrelated source roots without documenting the reason."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the project intentionally uses a framework convention that does not need a src directory.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the source layout is clear and consistent.",
    [CONFIDENCE_FIELD]: "medium"
},

  "S-005": {
    "problem": "Too many source files appear at the project root.",
    [WHYITMATTERS_TEXT]: "Root-level source clutter makes the project harder to navigate and hides module ownership boundaries.",
    [RECOMMENDEDFIX_TEXT]: "Move root-level source files into clear folders such as src, app, lib, components, routes, or packages based on responsibility.",
    [SAFEFIXORDER_TEXT]: [
        "Group files by responsibility.",
        "Move one small group at a time.",
        "Update imports and run typecheck after each move."
    ],
    "doNotDo": [
        "Do not move configuration files that belong at the root.",
        "Do not combine file movement with behavior changes."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the files are intentional root entry points or required by the framework/tooling.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after root-level source files are organized into clear folders.",
    [CONFIDENCE_FIELD]: "medium"
},

  "S-006": {
    "problem": "A Next.js app appears to be missing the required app layout.",
    [WHYITMATTERS_TEXT]: "Missing layout structure can break routing expectations and make app-level metadata, providers, and shell behavior unclear.",
    [RECOMMENDEDFIX_TEXT]: "Add the required app/layout file or correct the app-router structure so the Next.js app has a valid layout boundary.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the project uses the Next.js App Router.",
        "Add or repair the app layout file.",
        "Run the Next.js build or typecheck command."
    ],
    "doNotDo": [
        "Do not add App Router files to a Pages Router-only app.",
        "Do not mix router conventions without a migration plan."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the project intentionally uses Pages Router and does not use app routing.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the Next.js app has the expected layout structure.",
    [CONFIDENCE_FIELD]: "medium"
},

  "S-007": {
    "problem": "The project appears to mix Next.js App Router and Pages Router conventions.",
    [WHYITMATTERS_TEXT]: "Mixed router conventions can confuse routing ownership, duplicate layouts, and make migrations risky.",
    [RECOMMENDEDFIX_TEXT]: "Choose the intended routing model or document a deliberate migration boundary, then isolate or remove the outdated router path.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm whether the project is App Router, Pages Router, or in migration.",
        "Move or isolate routes according to the chosen model.",
        "Run routing and build checks."
    ],
    "doNotDo": [
        "Do not keep duplicate routes in both routers.",
        "Do not migrate routing and business logic in the same change."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the mixed routers are part of a documented incremental migration.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or be intentionally documented after router ownership is clear.",
    [CONFIDENCE_FIELD]: "medium"
},

  "S-008": {
    "problem": "A test file appears to be misplaced.",
    [WHYITMATTERS_TEXT]: "Misplaced tests are harder to discover, may not run in the expected test command, and weaken traceability to production code.",
    [RECOMMENDEDFIX_TEXT]: "Move the test beside the related source file or into the project’s standard test directory.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the source file the test covers.",
        "Move the test to the expected location.",
        "Run the test command to confirm discovery still works."
    ],
    "doNotDo": [
        "Do not rename or rewrite the test while moving it.",
        "Do not place tests where the runner will ignore them."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the project has a documented nonstandard test layout and the runner includes it.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the test file follows the project test layout.",
    [CONFIDENCE_FIELD]: "medium"
},

  "S-009": {
    "problem": "A generated file appears to be checked into a source folder.",
    [WHYITMATTERS_TEXT]: "Generated artifacts in source folders create noisy diffs, stale code risk, and confusion about what should be edited manually.",
    [RECOMMENDEDFIX_TEXT]: "Move generated files to an output folder, add the output to .gitignore when appropriate, or clearly mark generated files as non-editable.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm whether the file is generated.",
        "Find the generation command and output path.",
        "Move or ignore generated output without deleting real source."
    ],
    "doNotDo": [
        "Do not delete generated files if they are required and not reproducible.",
        "Do not edit generated files manually."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the generated file is intentionally committed as a stable artifact and clearly documented.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after generated output is no longer mixed with editable source files.",
    [CONFIDENCE_FIELD]: "high"
},

  "S-013": {
    "problem": "The TypeScript configuration structure appears incomplete or inconsistent.",
    [WHYITMATTERS_TEXT]: "Weak tsconfig structure can make typechecking inconsistent across packages, apps, tests, and build tools.",
    [RECOMMENDEDFIX_TEXT]: "Repair the tsconfig structure so the active config includes the intended source files, inherits shared settings correctly, and supports the project layout.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the active tsconfig used by the package or app.",
        "Check extends, include, exclude, and compilerOptions.",
        "Run typecheck from the same location used by CI."
    ],
    "doNotDo": [
        "Do not weaken strictness to hide config errors.",
        "Do not include generated output or build folders in typechecking."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if another documented tsconfig is the actual source of truth and the scanner did not resolve it.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the TypeScript config structure matches the project layout.",
    [CONFIDENCE_FIELD]: "medium"
},

  "R-001": {
    "problem": "A component has too many local state hooks.",
    [WHYITMATTERS_TEXT]: "Too many independent state values make component behavior harder to reason about and increase update bugs.",
    [RECOMMENDEDFIX_TEXT]: "Group related state, extract smaller components, or move complex transitions into a reducer.",
    [SAFEFIXORDER_TEXT]: [
        "Identify which state values change together.",
        "Group related state or extract a child component.",
        "Use a reducer only when transitions are genuinely complex."
    ],
    "doNotDo": [
        "Do not merge unrelated state into one vague object.",
        "Do not introduce a global store just to reduce hook count."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the state values are simple, independent, and the component remains easy to review.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after state ownership is clearer.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-002": {
    "problem": "Derived state appears duplicated instead of computed from its source.",
    [WHYITMATTERS_TEXT]: "Duplicated derived state can drift from the source value and create inconsistent UI behavior.",
    [RECOMMENDEDFIX_TEXT]: "Compute the derived value during render or memoize it from the source dependencies instead of storing it separately.",
    [SAFEFIXORDER_TEXT]: [
        "Find the original source value.",
        "Replace duplicated state with a computed value.",
        "Test updates to the source value."
    ],
    "doNotDo": [
        "Do not keep derived state synchronized manually with effects.",
        DO_NOT_MEMOIZE_WITH_MISSING_MESSAGE
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the duplicate value intentionally captures a historical snapshot.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the duplicate derived state is removed.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-003": {
    "problem": "A prop appears to be mirrored into local state.",
    [WHYITMATTERS_TEXT]: "Mirroring props can cause stale UI when the prop changes and local state does not update correctly.",
    [RECOMMENDEDFIX_TEXT]: "Use the prop directly, derive a value from it, or clearly separate initial state from controlled updates.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm whether the prop should remain controlled by the parent.",
        "Remove unnecessary local copy.",
        "Test parent updates after the change."
    ],
    "doNotDo": [
        "Do not sync props to state with effects unless there is a clear reset rule.",
        "Do not hide stale values behind manual synchronization."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the prop is intentionally used only as an initial value.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after prop ownership is clear.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-004": {
    "problem": "A state update may use a stale closure value.",
    [WHYITMATTERS_TEXT]: "Updates based on old captured state can lose changes during rapid or repeated updates.",
    [RECOMMENDEDFIX_TEXT]: "Use a functional state update when the next value depends on the previous value.",
    [SAFEFIXORDER_TEXT]: [
        "Find state setters that read the previous state value.",
        "Change them to functional updates.",
        "Test repeated interactions or concurrent updates."
    ],
    "doNotDo": [
        "Do not add missing dependencies blindly if the update should use previous state.",
        "Do not suppress hook dependency warnings without checking stale state risk."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the state value cannot change between render and update.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after previous-state updates use the functional form.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-005": {
    "problem": "State appears to be mutated before a setter call.",
    [WHYITMATTERS_TEXT]: "Mutating state directly can prevent React from detecting changes and can leak stale references.",
    [RECOMMENDEDFIX_TEXT]: "Create a new object or array when updating state instead of mutating the existing value.",
    [SAFEFIXORDER_TEXT]: [
        "Find the mutation before the setter.",
        "Replace it with an immutable update.",
        "Test that the UI updates correctly."
    ],
    "doNotDo": [
        "Do not mutate arrays or objects in place.",
        "Do not reuse the same reference after editing it."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the value is not React state or is a local temporary copy.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after state updates preserve immutability.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-007": {
    "problem": "An async effect updates state without a cleanup or cancellation guard.",
    [WHYITMATTERS_TEXT]: "Async work can finish after unmount or after newer requests, causing stale updates or warnings.",
    [RECOMMENDEDFIX_TEXT]: "Add a cleanup guard, AbortController, or request identity check before updating state.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the async effect.",
        "Add cancellation or mounted/request guard.",
        TEST_UNMOUNT_AND_RAPID_DEPENDENCY_LABEL
    ],
    "doNotDo": [
        "Do not ignore cleanup for requests that can outlive the component.",
        "Do not update state after cancellation."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the async work is guaranteed synchronous or cannot outlive the component.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after async state updates are guarded.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-008": {
    "problem": "Loading, error, and data state appear scattered across separate local state values.",
    [WHYITMATTERS_TEXT]: "Scattered async state can create impossible combinations, such as loading with stale errors or data.",
    [RECOMMENDEDFIX_TEXT]: "Model async state as one explicit status object or reducer with clear states.",
    [SAFEFIXORDER_TEXT]: [
        "List the allowed async states.",
        "Replace scattered booleans with a single state model.",
        "Test loading, success, empty, and error paths."
    ],
    "doNotDo": [
        "Do not keep unrelated booleans that can contradict each other.",
        "Do not lose empty-state handling while refactoring."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the states are independent and cannot conflict.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after async state has one coherent model.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-009": {
    "problem": "Multiple boolean states appear mutually exclusive.",
    [WHYITMATTERS_TEXT]: "Mutually exclusive booleans can accidentally become true at the same time and create invalid UI states.",
    [RECOMMENDEDFIX_TEXT]: "Replace mutually exclusive booleans with one explicit enum, status, or mode value.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the valid modes.",
        "Replace booleans with one status field.",
        "Test transitions between modes."
    ],
    "doNotDo": [
        "Do not add more booleans for new modes.",
        "Do not allow impossible state combinations."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the booleans are truly independent.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the UI mode is represented by one clear state value.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-010": {
    "problem": "A component file uses global mutable module state.",
    [WHYITMATTERS_TEXT]: "Mutable module state can leak across component instances, users, tests, or requests.",
    [RECOMMENDEDFIX_TEXT]: "Move mutable state into component state, a scoped store, request context, or an explicit cache with lifecycle rules.",
    [SAFEFIXORDER_TEXT]: [
        "Identify who owns the mutable value.",
        "Move it to the correct scoped owner.",
        "Test multiple component instances or requests."
    ],
    "doNotDo": [
        "Do not keep user-specific state at module scope.",
        "Do not hide mutable state behind vague module variables."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the value is a safe constant or stable shared cache with clear invalidation.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after mutable state is no longer stored globally in the component module.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-011": {
    "problem": "localStorage state is accessed without a runtime guard.",
    [WHYITMATTERS_TEXT]: "Direct browser storage access can fail during server rendering, tests, privacy modes, or unavailable storage conditions.",
    [RECOMMENDEDFIX_TEXT]: "Guard localStorage access behind a browser check and handle parse or storage failures.",
    [SAFEFIXORDER_TEXT]: [
        "Move storage access into a browser-only path.",
        "Add try/catch for read and parse failures.",
        "Test server render and empty storage."
    ],
    "doNotDo": [
        "Do not read localStorage during server render.",
        "Do not assume stored JSON is valid."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the code is guaranteed to run only in the browser and failures are handled elsewhere.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after storage access is guarded.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-012": {
    "problem": "A context provider value appears to be recreated every render.",
    [WHYITMATTERS_TEXT]: "Changing provider value identity can re-render all consumers even when the underlying data did not change.",
    [RECOMMENDEDFIX_TEXT]: "Memoize the provider value with correct dependencies or split stable actions from changing state.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the provider value object or function.",
        "Memoize it with complete dependencies.",
        "Verify consumers update only when expected."
    ],
    "doNotDo": [
        DO_NOT_MEMOIZE_WITH_MISSING_MESSAGE,
        "Do not hide frequently changing values inside a global context."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the provider has very few consumers or value identity is intentionally changing.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the provider value has stable identity where appropriate.",
    [CONFIDENCE_FIELD]: "medium"
},

  "R-013": {
    "problem": "Props appear to be drilled through multiple component layers.",
    [WHYITMATTERS_TEXT]: "Deep prop drilling makes component boundaries noisy and increases change impact across unrelated layers.",
    [RECOMMENDEDFIX_TEXT]: "Move state closer to the consumers, compose components differently, or introduce a scoped context for truly shared data.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm which component actually owns the data.",
        "Remove pass-through props where possible.",
        "Use scoped context only when several descendants need the same data."
    ],
    "doNotDo": [
        "Do not introduce global state just to avoid a few props.",
        "Do not hide ownership behind broad context."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the prop chain is shallow and intentional for explicit composition.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after state ownership and prop flow are simpler.",
    [CONFIDENCE_FIELD]: "medium"
},

  "R-014": {
    "problem": "Duplicate state appears to exist in the same component or flow.",
    [WHYITMATTERS_TEXT]: "Duplicate state can drift and make the UI show conflicting values.",
    [RECOMMENDEDFIX_TEXT]: "Keep one source of truth and derive the other value from it when needed.",
    [SAFEFIXORDER_TEXT]: [
        "Find the authoritative state value.",
        "Remove or derive duplicate values.",
        "Test updates from every path that changes the state."
    ],
    "doNotDo": [
        "Do not synchronize duplicates manually with effects.",
        "Do not keep two editable copies without a conflict rule."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the duplicate state intentionally represents a draft or snapshot.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after duplicate state is consolidated.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-015": {
    "problem": "Derived state appears to be stored instead of computed.",
    [WHYITMATTERS_TEXT]: "Stored derived values can become stale when their inputs change.",
    [RECOMMENDEDFIX_TEXT]: "Compute the derived value from its inputs or memoize it with complete dependencies.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the source inputs.",
        "Replace stored derived state with a computed value.",
        "Test input changes and edge cases."
    ],
    "doNotDo": [
        "Do not use effects only to keep derived state synchronized.",
        DO_NOT_MEMOIZE_WITH_MISSING_MESSAGE
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the value is intentionally captured at a point in time.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after derived state is computed from its source.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-016": {
    "problem": "State appears to be mutated directly.",
    [WHYITMATTERS_TEXT]: "Direct mutation can bypass change detection and create unpredictable UI updates.",
    [RECOMMENDEDFIX_TEXT]: "Use immutable updates for objects and arrays, creating a new reference for the changed value.",
    [SAFEFIXORDER_TEXT]: [
        "Find the direct mutation.",
        "Replace it with a spread, map, filter, or structured copy update.",
        "Test that the UI reacts to the update."
    ],
    "doNotDo": [
        "Do not mutate nested state in place.",
        "Do not reuse the same object or array reference."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the value is not React state or is a local temporary variable.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after direct state mutation is removed.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-017": {
    "problem": "A global store appears to hold data that is only local to one component or small UI area.",
    [WHYITMATTERS_TEXT]: "Overusing global state increases coupling and makes local behavior harder to test and change.",
    [RECOMMENDEDFIX_TEXT]: "Move local-only data back into component state, a local reducer, or a scoped provider.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm whether other distant components really need the state.",
        "Move local-only state closer to its UI owner.",
        "Test affected interactions."
    ],
    "doNotDo": [
        "Do not put temporary UI state in a global store by default.",
        "Do not break legitimate shared state used across routes or features."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the state is truly shared across distant parts of the app.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after local-only data is scoped locally.",
    [CONFIDENCE_FIELD]: "medium"
},

  "R-018": {
    "problem": "Local state appears to hold data that is shared across multiple owners.",
    [WHYITMATTERS_TEXT]: "Shared data stored locally can create inconsistent views and duplicate update paths.",
    [RECOMMENDEDFIX_TEXT]: "Lift the state to the nearest shared owner, use a scoped context, or connect it to the existing shared data source.",
    [SAFEFIXORDER_TEXT]: [
        "Identify every consumer and updater.",
        "Choose the nearest shared owner.",
        "Test updates from all affected components."
    ],
    "doNotDo": [
        "Do not duplicate shared data in several local states.",
        "Do not jump directly to global state if a closer owner is enough."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the local copy is intentionally independent.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after shared data has one clear owner.",
    [CONFIDENCE_FIELD]: "medium"
},

  "R-019": {
    "problem": "State may be updated after a component unmounts.",
    [WHYITMATTERS_TEXT]: "Late state updates can create warnings, stale UI, or race conditions after async work finishes.",
    [RECOMMENDEDFIX_TEXT]: "Cancel the async work or guard the setter so state updates only happen while the component is current.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the async path that calls the setter.",
        "Add cleanup, cancellation, or request identity checks.",
        TEST_UNMOUNT_AND_RAPID_DEPENDENCY_LABEL
    ],
    "doNotDo": [
        "Do not ignore cleanup for long-running async work.",
        "Do not update state after a request was superseded."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the async path cannot outlive the component.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after async state updates are lifecycle-safe.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-020": {
    "problem": "The same data appears to have multiple sources of truth.",
    [WHYITMATTERS_TEXT]: "Multiple sources of truth can drift and make updates unpredictable.",
    [RECOMMENDEDFIX_TEXT]: "Choose one authoritative source and derive or subscribe to it everywhere else.",
    [SAFEFIXORDER_TEXT]: [
        "Identify all competing sources.",
        "Choose the owner based on update responsibility.",
        "Remove duplicate update paths."
    ],
    "doNotDo": [
        "Do not manually synchronize competing state sources.",
        "Do not leave two writable owners for the same data."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the values represent different lifecycle stages, such as saved data and editable draft.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the data has one authoritative source.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-021": {
    "problem": "State naming appears unclear or misleading.",
    [WHYITMATTERS_TEXT]: "Unclear state names make ownership, meaning, and valid transitions harder to understand.",
    [RECOMMENDEDFIX_TEXT]: "Rename state variables to describe the domain value, status, mode, or user-visible meaning.",
    [SAFEFIXORDER_TEXT]: [
        "Identify what the state actually represents.",
        "Rename the state and setter consistently.",
        "Run typecheck and tests to catch missed references."
    ],
    "doNotDo": [
        "Do not use vague names like data, value, flag, or temp when the meaning is known.",
        "Do not rename behavior while changing names."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the state name is clear in its immediate domain context.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after state names clearly describe their purpose.",
    [CONFIDENCE_FIELD]: "medium"
},

  "R-022": {
    "problem": "Complex state logic appears to be managed without a reducer or clear transition model.",
    [WHYITMATTERS_TEXT]: "Complex state transitions spread across setters are harder to test and can allow invalid states.",
    [RECOMMENDEDFIX_TEXT]: "Move complex transitions into a reducer, state machine, or explicit transition helper.",
    [SAFEFIXORDER_TEXT]: [
        "List valid states and transitions.",
        "Move transition logic into one reducer or helper.",
        "Test key transitions and invalid paths."
    ],
    "doNotDo": [
        "Do not introduce a reducer for simple independent values.",
        "Do not keep transition logic split across many handlers."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the state is simple despite several fields.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after complex state transitions are centralized.",
    [CONFIDENCE_FIELD]: "medium"
},

  "R-023": {
    "problem": "A component has many useState calls.",
    [WHYITMATTERS_TEXT]: "Many state hooks often indicate mixed responsibilities or a missing state model.",
    [RECOMMENDEDFIX_TEXT]: "Group related fields, extract smaller components, or use a reducer for related transitions.",
    [SAFEFIXORDER_TEXT]: [
        "Separate independent state from related state.",
        "Extract UI sections with their own state first.",
        "Introduce a reducer only for related transitions."
    ],
    "doNotDo": [
        "Do not combine unrelated state just to reduce the count.",
        "Do not introduce global state unnecessarily."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if each state value is independent and the component remains readable.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after state responsibilities are clearer.",
    [CONFIDENCE_FIELD]: "medium"
},

  "R-024": {
    "problem": "State reset logic appears scattered across multiple places.",
    [WHYITMATTERS_TEXT]: "Scattered reset logic can leave stale fields behind and makes future state changes risky.",
    [RECOMMENDEDFIX_TEXT]: "Centralize reset behavior in one helper, reducer action, or initial-state factory.",
    [SAFEFIXORDER_TEXT]: [
        "Find all reset paths.",
        "Create one reset helper or reducer action.",
        "Test reset after success, cancel, error, and navigation flows."
    ],
    "doNotDo": [
        "Do not duplicate reset assignments across handlers.",
        "Do not reset only some related fields."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the reset paths intentionally affect different subsets of state.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after reset behavior has one clear implementation.",
    [CONFIDENCE_FIELD]: "medium"
},

  "R-901": {
    "problem": "An async effect updates state without a cleanup guard.",
    [WHYITMATTERS_TEXT]: "Late async updates can race with unmounts or newer requests.",
    [RECOMMENDEDFIX_TEXT]: "Add an effect cleanup guard, AbortController, or request identity check before setting state.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the async effect.",
        "Add cancellation or request identity handling.",
        TEST_UNMOUNT_AND_RAPID_DEPENDENCY_LABEL
    ],
    "doNotDo": [
        "Do not ignore stale async results.",
        "Do not update state after the effect has been cleaned up."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the async task cannot outlive the current render lifecycle.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after async effect updates are cleanup-safe.",
    [CONFIDENCE_FIELD]: "high"
},

  "R-902": {
    "problem": "A component file uses mutable module-level state.",
    [WHYITMATTERS_TEXT]: "Mutable module state can leak between component instances and create hard-to-reproduce behavior.",
    [RECOMMENDEDFIX_TEXT]: "Move mutable values into component state, refs, scoped context, or a deliberate cache with lifecycle rules.",
    [SAFEFIXORDER_TEXT]: [
        "Identify whether the value is user-specific, instance-specific, or a real cache.",
        "Move instance-specific values into component scope.",
        "Test multiple component instances."
    ],
    "doNotDo": [
        "Do not keep user-specific or instance-specific values at module scope.",
        "Do not hide mutable state behind generic variables."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the value is an intentional stable cache or constant.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after mutable state is scoped correctly.",
    [CONFIDENCE_FIELD]: "high"
},

  "P-002": {
    "problem": "Independent async operations appear to run sequentially.",
    [WHYITMATTERS_TEXT]: "Sequential awaits can create avoidable latency when requests or computations do not depend on each other.",
    [RECOMMENDEDFIX_TEXT]: "Run independent async work concurrently with Promise.all or a clear batching helper, while keeping dependent operations sequential.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the awaited operations are independent.",
        "Group only independent promises together.",
        "Run tests and check error behavior after the change."
    ],
    "doNotDo": [
        "Do not parallelize operations that depend on each other.",
        "Do not hide partial failure behavior."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if each await depends on the result or side effect of the previous await.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after independent async work no longer creates a waterfall.",
    [CONFIDENCE_FIELD]: "high"
},

  "P-003": {
    "problem": "A list render appears unbounded or too large for safe UI performance.",
    [WHYITMATTERS_TEXT]: "Rendering large lists at once can slow initial render, increase memory use, and create poor interaction responsiveness.",
    [RECOMMENDEDFIX_TEXT]: "Add pagination, virtualization, filtering, or a visible limit before rendering large collections.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the maximum possible list size.",
        "Add a bounded render strategy.",
        "Test empty, small, and large list states."
    ],
    "doNotDo": [
        "Do not slice data without explaining the hidden items to users.",
        "Do not virtualize simple small lists unnecessarily."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the list is provably small and bounded by the domain.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the component renders a bounded or virtualized list.",
    [CONFIDENCE_FIELD]: "high"
},

  "P-004": {
    "problem": "A React list uses the array index as a key.",
    [WHYITMATTERS_TEXT]: "Index keys can cause incorrect component reuse when items are inserted, removed, sorted, or filtered.",
    [RECOMMENDEDFIX_TEXT]: "Use a stable item identifier as the React key, such as an id, slug, code, or stable composite key.",
    [SAFEFIXORDER_TEXT]: [
        "Find the source data for a stable identifier.",
        "Replace the index key with that identifier.",
        "Test insert, remove, and reorder behavior."
    ],
    "doNotDo": [
        "Do not create random keys during render.",
        "Do not use index keys for reorderable or editable lists."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the list is static, never reordered, and has no item state.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after list items use stable keys.",
    [CONFIDENCE_FIELD]: "high"
},

  "P-005": {
    "problem": "Heavy computation appears to run during render.",
    [WHYITMATTERS_TEXT]: "Expensive render-time work can block the UI and repeat unnecessarily on every re-render.",
    [RECOMMENDEDFIX_TEXT]: "Move heavy computation outside render, memoize it with correct dependencies, or precompute it at the data boundary.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the computation is expensive or repeated.",
        "Move or memoize the computation without changing output.",
        "Test dependency changes to avoid stale results."
    ],
    "doNotDo": [
        DO_NOT_MEMOIZE_WITH_MISSING_MESSAGE,
        "Do not optimize tiny computations that are not actually costly."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the operation is cheap, bounded, and not repeated in hot render paths.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after heavy work no longer runs directly in render.",
    [CONFIDENCE_FIELD]: "high"
},

  "P-006": {
    "problem": "Inline object or function props are passed inside a large list.",
    [WHYITMATTERS_TEXT]: "New object and function identities can force unnecessary child re-renders in repeated list items.",
    [RECOMMENDEDFIX_TEXT]: "Move stable props outside the list item render or memoize callbacks and objects with correct dependencies.",
    [SAFEFIXORDER_TEXT]: [
        "Identify inline props inside repeated items.",
        "Extract stable constants or memoized callbacks.",
        "Verify child rendering behavior remains correct."
    ],
    "doNotDo": [
        "Do not add useCallback or useMemo everywhere blindly.",
        "Do not omit dependencies to force stability."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the list is small or the child is not memoized and re-render cost is negligible.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after repeated list items receive stable props where it matters.",
    [CONFIDENCE_FIELD]: "medium"
},

  "P-007": {
    "problem": "A raw image tag may bypass framework image optimization.",
    [WHYITMATTERS_TEXT]: "Unoptimized images can increase page weight, slow loading, and hurt responsive rendering.",
    [RECOMMENDEDFIX_TEXT]: "Use the framework image component or add explicit image sizing, lazy loading, and optimization strategy.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the image is user-visible and performance-relevant.",
        "Replace with the framework image component where appropriate.",
        "Verify dimensions, loading behavior, and layout stability."
    ],
    "doNotDo": [
        "Do not replace icons or tiny decorative images unnecessarily.",
        "Do not remove alt text while changing image rendering."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the image is tiny, decorative, already optimized, or outside framework optimization scope.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after image rendering uses the project’s optimization path.",
    [CONFIDENCE_FIELD]: "medium"
},

  "P-008": {
    "problem": "A heavy client-side import may be loaded eagerly.",
    [WHYITMATTERS_TEXT]: "Large client bundles slow initial load and make users pay for code before it is needed.",
    [RECOMMENDEDFIX_TEXT]: "Move the heavy dependency behind a dynamic import, lazy boundary, or server-side path when safe.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the import is client-side and heavy.",
        "Check whether it is needed on initial render.",
        "Move it to a dynamic or deferred loading path and test loading states."
    ],
    "doNotDo": [
        "Do not dynamically import code required for first paint without a loading plan.",
        "Do not move server-only code into the client bundle."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the dependency is small, tree-shaken, or required immediately.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after heavy code is no longer eagerly loaded in the client path.",
    [CONFIDENCE_FIELD]: "medium"
},

  "P-009": {
    "problem": "A server fetch does not show a clear cache or revalidation strategy.",
    [WHYITMATTERS_TEXT]: "Unclear server fetch caching can cause stale data, unnecessary load, or inconsistent rendering behavior.",
    [RECOMMENDEDFIX_TEXT]: "Declare the intended cache, no-store, revalidate, or tag strategy for the server fetch.",
    [SAFEFIXORDER_TEXT]: [
        "Decide whether the data should be fresh, cached, or revalidated.",
        "Add the matching fetch/cache option.",
        "Test behavior for repeat requests and updates."
    ],
    "doNotDo": [
        "Do not cache user-specific or sensitive data accidentally.",
        "Do not disable caching globally without a reason."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if caching is controlled by a wrapper or framework convention the scanner cannot see.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the server fetch has an explicit caching strategy.",
    [CONFIDENCE_FIELD]: "high"
},

  "P-010": {
    "problem": "Date or Intl objects appear to be allocated repeatedly during render.",
    [WHYITMATTERS_TEXT]: "Repeated formatter allocation in render can add avoidable cost in hot UI paths and large lists.",
    [RECOMMENDEDFIX_TEXT]: "Move Date or Intl formatter creation outside render or memoize it with correct locale and option dependencies.",
    [SAFEFIXORDER_TEXT]: [
        "Identify repeated formatter creation.",
        "Extract stable formatter setup.",
        "Verify locale, timezone, and formatting output remain correct."
    ],
    "doNotDo": [
        "Do not share formatters across incompatible locales or options.",
        DO_NOT_MEMOIZE_WITH_MISSING_MESSAGE
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the code is not in a repeated render path or the allocation is negligible.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after repeated formatter allocation is removed from render.",
    [CONFIDENCE_FIELD]: "medium"
},

  "P-011": {
    "problem": "JSON parsing appears to happen repeatedly during render.",
    [WHYITMATTERS_TEXT]: "Repeated JSON parsing in render can block UI updates and hide parsing failures in presentation code.",
    [RECOMMENDEDFIX_TEXT]: "Parse JSON once at the data boundary, validate the result, and pass typed data into the render path.",
    [SAFEFIXORDER_TEXT]: [
        "Find where the JSON string enters the component.",
        "Parse and validate it before render.",
        "Handle parse failure explicitly."
    ],
    "doNotDo": [
        "Do not parse untrusted JSON repeatedly in render.",
        "Do not ignore parse errors with a blanket fallback."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the JSON string is tiny, static, and parsed outside hot paths.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after JSON parsing is moved out of repeated render execution.",
    [CONFIDENCE_FIELD]: "high"
},

  "P-901": {
    "problem": "A heavy local UI component appears suitable for dynamic loading.",
    [WHYITMATTERS_TEXT]: "Large rarely-used UI sections can inflate the initial bundle and slow the first usable screen.",
    [RECOMMENDEDFIX_TEXT]: "Dynamically import the heavy component or split it behind a route, tab, modal, or interaction boundary.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the component is heavy and not needed immediately.",
        "Add a dynamic import or lazy boundary.",
        "Provide an appropriate loading state."
    ],
    "doNotDo": [
        "Do not lazy-load above-the-fold critical UI without measuring impact.",
        "Do not hide loading failures."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the component is small or required for the initial screen.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the heavy component is split from the initial client path.",
    [CONFIDENCE_FIELD]: "medium"
},

  "A-003": {
    "problem": "Environment variables are used but not documented for contributors or deployment.",
    [WHYITMATTERS_TEXT]: "Undocumented environment requirements cause failed local setup, broken CI runs, and unclear deployment assumptions.",
    [RECOMMENDEDFIX_TEXT]: "Document required environment variables in the README or setup documentation, including purpose and whether each value is required or optional.",
    [SAFEFIXORDER_TEXT]: [
        "Find the environment variables used by the project.",
        "Document required variables without exposing secret values.",
        "Verify the documented setup matches the actual runtime configuration."
    ],
    "doNotDo": [
        "Do not commit real secrets.",
        "Do not document vague placeholder names that do not match the code."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if environment variables are documented in another clear root-level setup document.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after required environment variables are documented clearly.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-004": {
    "problem": "The project is missing an environment example file.",
    [WHYITMATTERS_TEXT]: "Without an example environment file, contributors must guess required keys and setup fails more often.",
    [RECOMMENDEDFIX_TEXT]: "Add a .env.example or equivalent template with safe placeholder values for required environment variables.",
    [SAFEFIXORDER_TEXT]: [
        "List required environment keys.",
        "Add safe placeholders only.",
        "Cross-check the example file against the documented setup."
    ],
    "doNotDo": [
        "Do not copy real .env values.",
        "Do not include production secrets or tokens."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the project intentionally uses another documented environment-template convention.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after a safe environment example file exists.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-006": {
    "problem": "The project is missing a linter configuration.",
    [WHYITMATTERS_TEXT]: "Without linting rules, code style, correctness checks, and review expectations become inconsistent.",
    [RECOMMENDEDFIX_TEXT]: "Add or restore the project’s linter configuration and ensure the lint command uses it.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm which linter the project uses.",
        "Add the matching configuration file.",
        "Run the lint command and fix only directly related issues."
    ],
    "doNotDo": [
        "Do not add a config for a linter that is not installed.",
        "Do not use a blanket ignore to hide real issues."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if linting is inherited from a parent workspace configuration.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after a usable linter configuration is present.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-007": {
    "problem": "The project is missing a formatter configuration.",
    [WHYITMATTERS_TEXT]: "Without formatting rules, diffs become noisy and teams spend review time on style instead of behavior.",
    [RECOMMENDEDFIX_TEXT]: "Add the project’s formatter configuration and connect it to the expected format or check command.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the formatter used by the project.",
        "Add the configuration file.",
        "Run formatting check before applying broad formatting changes."
    ],
    "doNotDo": [
        "Do not reformat the whole repository in the same commit as behavior changes.",
        "Do not add formatter config that conflicts with existing tooling."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if formatting is enforced by a parent workspace or external tool configuration.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after a formatter configuration is available.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-008": {
    "problem": "Build output appears unignored or at risk of being committed.",
    [WHYITMATTERS_TEXT]: "Generated build artifacts pollute reviews, increase repository size, and can hide real source changes.",
    [RECOMMENDEDFIX_TEXT]: "Update .gitignore to exclude build output folders and remove already-tracked generated artifacts when safe.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the build output path.",
        "Add it to .gitignore.",
        "Remove tracked artifacts only after confirming they are generated output."
    ],
    "doNotDo": [
        "Do not ignore real source directories.",
        "Do not delete generated files that are intentionally committed by project policy."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the output is intentionally committed as a distributable artifact.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after build output is excluded from source control.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-009": {
    "problem": "The project does not appear to contain test files.",
    [WHYITMATTERS_TEXT]: "A project without tests has weak regression protection and makes future changes harder to trust.",
    [RECOMMENDEDFIX_TEXT]: "Add the first meaningful test file for a real production behavior and wire it into the project test command.",
    [SAFEFIXORDER_TEXT]: [
        "Pick one stable production behavior.",
        "Add a focused test for that behavior.",
        "Run the test command and rerun procli quality."
    ],
    "doNotDo": [
        "Do not add empty placeholder tests.",
        "Do not create tests that only assert true."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if tests live outside the scanned path and are documented.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the project contains at least one meaningful test file.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-010": {
    "problem": "The source structure is too flat to communicate ownership and responsibility clearly.",
    [WHYITMATTERS_TEXT]: "Flat source folders become harder to navigate as the project grows and responsibilities blur.",
    [RECOMMENDEDFIX_TEXT]: "Group source files by feature, layer, domain, or responsibility using the project’s intended architecture.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the dominant responsibilities in the source folder.",
        "Move closely related files together first.",
        "Update imports and run tests after each small move."
    ],
    "doNotDo": [
        "Do not reorganize the whole project in one risky commit.",
        "Do not create folders without a clear ownership rule."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the project is intentionally tiny and unlikely to grow.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the source tree has clearer responsibility grouping.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-011": {
    "problem": "File naming is inconsistent across the project.",
    [WHYITMATTERS_TEXT]: "Inconsistent naming makes files harder to find, increases duplicate patterns, and weakens contributor expectations.",
    [RECOMMENDEDFIX_TEXT]: "Choose one naming convention for similar file types and rename inconsistent files gradually.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the dominant naming convention.",
        "Rename one small group of files at a time.",
        "Update imports and run typecheck after each rename."
    ],
    "doNotDo": [
        "Do not mix naming cleanup with behavior changes.",
        "Do not rename public package entry points without checking consumers."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if different naming conventions intentionally represent different file roles.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after similar files follow a consistent naming convention.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-012": {
    "problem": "A source directory is large enough to suggest unclear internal structure.",
    [WHYITMATTERS_TEXT]: "Oversized directories make ownership, navigation, and review scope harder to manage.",
    [RECOMMENDEDFIX_TEXT]: "Split the directory into smaller responsibility-based folders such as features, components, services, utilities, or domain areas.",
    [SAFEFIXORDER_TEXT]: [
        "Identify natural responsibility clusters.",
        "Move the least risky cluster first.",
        "Update imports and run tests after each move."
    ],
    "doNotDo": [
        "Do not create arbitrary folders just to reduce file count.",
        "Do not move unrelated files together."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the directory is generated, vendored, or intentionally flat by framework convention.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the directory is split into clearer responsibility areas.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-013": {
    "problem": "Important folders exist but appear empty.",
    [WHYITMATTERS_TEXT]: "Empty important folders create misleading architecture signals and make contributors unsure what belongs there.",
    [RECOMMENDEDFIX_TEXT]: "Remove empty folders or add the intended starter file, README, or placeholder only when the folder has a real planned purpose.",
    [SAFEFIXORDER_TEXT]: [
        "Check whether the folder is intentionally reserved.",
        "Remove unused empty folders.",
        "Document the purpose if the folder must remain."
    ],
    "doNotDo": [
        "Do not keep empty architecture folders without explanation.",
        "Do not add meaningless placeholder files."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the folder is required by tooling or deployment and documented.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after empty important folders are removed or given a clear purpose.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-014": {
    "problem": "The project contains configuration files that may conflict.",
    [WHYITMATTERS_TEXT]: "Conflicting configs create inconsistent local, CI, build, lint, or runtime behavior.",
    [RECOMMENDEDFIX_TEXT]: "Identify the active configuration source of truth and remove, merge, or clearly document competing configuration files.",
    [SAFEFIXORDER_TEXT]: [
        "List the conflicting config files.",
        "Confirm which one tooling actually uses.",
        "Merge or delete stale config after validation."
    ],
    "doNotDo": [
        "Do not keep two configs that disagree silently.",
        "Do not delete config files before checking CI and package scripts."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the configs target different tools, packages, or environments and that separation is clear.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after configuration ownership is unambiguous.",
    [CONFIDENCE_FIELD]: "high"
},

  "A-015": {
    "problem": "A public package appears to be missing a license file or license metadata.",
    [WHYITMATTERS_TEXT]: "Missing license information creates legal and adoption uncertainty for package consumers.",
    [RECOMMENDEDFIX_TEXT]: "Add the intended license file or package metadata after confirming the correct license for the project.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm whether the package is public or private.",
        "Choose the approved license with the project owner.",
        "Add LICENSE and package metadata consistently."
    ],
    "doNotDo": [
        "Do not guess a license for someone else’s project.",
        "Do not mark a package public without license review."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the package is private or license information is inherited from a documented repository-level policy.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after license information is present or the package is clearly private.",
    [CONFIDENCE_FIELD]: "high"
},

  "G-001": {
    "problem": "TypeScript strictness is loose in configuration.",
    [WHYITMATTERS_TEXT]: "Loose compiler settings allow unsafe assumptions to survive until runtime.",
    [RECOMMENDEDFIX_TEXT]: "Enable strict TypeScript settings or document and close the exact strictness gaps deliberately.",
    [SAFEFIXORDER_TEXT]: [
        "Inspect the active tsconfig.",
        "Enable strict settings in small batches.",
        "Fix compiler errors with real types and narrowing."
    ],
    "doNotDo": [
        "Do not enable strictness and then hide errors with any or ts-ignore.",
        "Do not weaken config to make the finding disappear."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if strict settings are inherited from another tsconfig the scanner did not detect.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after active TypeScript config enforces strict checks.",
    [CONFIDENCE_FIELD]: "high"
},

  "G-002": {
    "problem": "allowJs is enabled in a TypeScript project.",
    [WHYITMATTERS_TEXT]: "Allowing JavaScript inside TypeScript projects can weaken type coverage and make migration boundaries unclear.",
    [RECOMMENDEDFIX_TEXT]: "Disable allowJs when the project should be fully typed, or document the migration boundary and exclude legacy JavaScript deliberately.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm whether JavaScript files are intentional.",
        "Migrate or isolate remaining JavaScript files.",
        "Disable allowJs when no longer needed."
    ],
    "doNotDo": [
        "Do not disable allowJs before checking existing JavaScript entry points.",
        "Do not keep mixed language mode without a migration reason."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the project intentionally supports JavaScript files and documents that policy.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after allowJs is disabled or the mixed-language policy is explicit.",
    [CONFIDENCE_FIELD]: "high"
},

  "G-003": {
    "problem": "skipLibCheck is disabled, which may slow validation or expose external type noise.",
    [WHYITMATTERS_TEXT]: "Library type checking can create noisy failures that are outside the project’s control and slow feedback loops.",
    [RECOMMENDEDFIX_TEXT]: "Enable skipLibCheck unless the project intentionally validates all dependency type definitions.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm whether dependency type checking is required.",
        "Set skipLibCheck according to project policy.",
        "Run typecheck to verify project-owned errors remain visible."
    ],
    "doNotDo": [
        "Do not use skipLibCheck to hide project-owned type errors.",
        "Do not change compiler settings without checking CI impact."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the project deliberately checks library declarations as part of its quality policy.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after skipLibCheck matches the project’s intended compiler policy.",
    [CONFIDENCE_FIELD]: "medium"
},

  "G-004": {
    "problem": "A TypeScript project is missing an active tsconfig.",
    [WHYITMATTERS_TEXT]: "Without tsconfig, compiler behavior, path aliases, strictness, and included files are unclear.",
    [RECOMMENDEDFIX_TEXT]: "Add a tsconfig.json or package-level tsconfig that defines the project’s TypeScript compilation policy.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the project root or package root.",
        "Add the appropriate tsconfig.",
        "Run typecheck to validate included files and compiler options."
    ],
    "doNotDo": [
        "Do not add a generic tsconfig that ignores the actual source tree.",
        "Do not leave TypeScript behavior to tool defaults."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if tsconfig is inherited from a parent workspace and resolved by the actual build.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after a valid active tsconfig is present.",
    [CONFIDENCE_FIELD]: "high"
},

  "G-005": {
    "problem": "React strict mode appears disabled in Next.js configuration.",
    [WHYITMATTERS_TEXT]: "React strict mode helps reveal unsafe rendering patterns and lifecycle assumptions during development.",
    [RECOMMENDEDFIX_TEXT]: "Enable reactStrictMode unless the project has a documented compatibility blocker.",
    [SAFEFIXORDER_TEXT]: [
        "Inspect next.config.",
        "Enable reactStrictMode.",
        "Run the app and tests to catch development-only behavior issues."
    ],
    "doNotDo": [
        "Do not disable strict mode without documenting the blocker.",
        "Do not ignore warnings revealed by strict mode."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if strict mode is enabled elsewhere or the project uses a framework version where the setting is not applicable.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after React strict mode is enabled or clearly justified.",
    [CONFIDENCE_FIELD]: "medium"
},

  "G-006": {
    "problem": "A JSON configuration file is invalid.",
    [WHYITMATTERS_TEXT]: "Invalid JSON can break tooling, CI, builds, or package metadata loading.",
    [RECOMMENDEDFIX_TEXT]: "Fix the JSON syntax and rerun the command that consumes the configuration.",
    [SAFEFIXORDER_TEXT]: [
        "Open the reported JSON file.",
        "Fix syntax issues such as trailing commas, comments, or malformed strings.",
        "Run validation or the related tool command."
    ],
    "doNotDo": [
        "Do not replace the config without preserving required settings.",
        "Do not ignore parse errors in project configuration."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the file is not actually JSON despite its extension or path convention.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the configuration file parses correctly.",
    [CONFIDENCE_FIELD]: "high"
},

  "G-007": {
    "problem": "Package validation scripts are missing.",
    [WHYITMATTERS_TEXT]: "Without standard validation scripts, contributors and CI may skip typecheck, lint, test, or build checks.",
    [RECOMMENDEDFIX_TEXT]: "Add package scripts that run the project’s available validation tools, especially check, typecheck, lint, test, and build where applicable.",
    [SAFEFIXORDER_TEXT]: [
        "Identify installed validation tools.",
        "Add scripts only for tools that exist.",
        "Make check run the strongest practical validation chain."
    ],
    "doNotDo": [
        "Do not add scripts that call missing tools.",
        "Do not make check pass without running meaningful validation."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if validation is intentionally managed by a parent workspace command.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after package scripts expose predictable validation commands.",
    [CONFIDENCE_FIELD]: "high"
},

  "G-008": {
    "problem": "A dependency version uses wildcard or latest-style versioning.",
    [WHYITMATTERS_TEXT]: "Floating dependency versions make installs less reproducible and can introduce unexpected breakage.",
    [RECOMMENDEDFIX_TEXT]: "Pin the dependency to an explicit compatible version range used by the project.",
    [SAFEFIXORDER_TEXT]: [
        "Identify wildcard or latest dependencies.",
        "Choose a stable version or controlled range.",
        "Reinstall and run tests or typecheck."
    ],
    "doNotDo": [
        "Do not use latest in production dependencies.",
        "Do not update unrelated dependencies in the same change."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the dependency is intentionally floating in a controlled template or fixture.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after dependency versions are explicit and reproducible.",
    [CONFIDENCE_FIELD]: "high"
},

  "G-013": {
    "problem": "A monorepo workspace may not inherit TypeScript configuration consistently.",
    [WHYITMATTERS_TEXT]: "Inconsistent tsconfig inheritance creates different strictness, path, and module behavior across packages.",
    [RECOMMENDEDFIX_TEXT]: "Align package tsconfig files with the monorepo base config and document intentional package-level overrides.",
    [SAFEFIXORDER_TEXT]: [
        "Find the base tsconfig.",
        "Check each package tsconfig extends the intended base.",
        "Keep only necessary package-specific overrides."
    ],
    "doNotDo": [
        "Do not duplicate the entire base config into every package.",
        "Do not allow packages to silently weaken strictness."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if packages intentionally use separate compiler policies and that is documented.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after workspace TypeScript inheritance is consistent.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-001": {
    "problem": "A fetch or API call does not have clear error handling.",
    [WHYITMATTERS_TEXT]: "Uncaught request failures can create silent UI failures, unclear logs, and inconsistent recovery behavior.",
    [RECOMMENDEDFIX_TEXT]: "Wrap the request in a deliberate error-handling path. Return or throw a typed failure result that callers can handle consistently.",
    [SAFEFIXORDER_TEXT]: [
        "Find the request call and its caller.",
        "Add try/catch or equivalent error handling around the boundary.",
        "Verify the caller shows or handles the failure state."
    ],
    "doNotDo": [
        "Do not swallow the error silently.",
        "Do not expose raw internal errors directly to users."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if an outer framework boundary reliably handles this exact failure path.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after request failures have a clear handled path.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-002": {
    "problem": "A fetch response is used without checking its status.",
    [WHYITMATTERS_TEXT]: "HTTP failures can still produce a response object, so using the body without checking status can hide failed requests.",
    [RECOMMENDEDFIX_TEXT]: "Check response.ok or the expected status range before parsing or using the response body.",
    [SAFEFIXORDER_TEXT]: [
        "Locate the fetch response.",
        "Add an explicit status check before parsing.",
        "Return a typed error result or throw a controlled error when the status is not acceptable."
    ],
    "doNotDo": [
        "Do not assume JSON parsing means the request succeeded.",
        "Do not duplicate inconsistent status handling in every caller."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if a shared fetch wrapper already guarantees status validation.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after response status is checked before the body is used.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-003": {
    "problem": "An API response is not normalized before it leaves the boundary.",
    [WHYITMATTERS_TEXT]: "Inconsistent response shapes force callers to guess success, failure, data, and error structures.",
    [RECOMMENDEDFIX_TEXT]: "Return a consistent response shape such as { success, data, error } or the project’s established API result contract.",
    [SAFEFIXORDER_TEXT]: [
        "Identify all return branches.",
        "Normalize success and failure responses to one shape.",
        "Update callers only where the response contract changes."
    ],
    "doNotDo": [
        "Do not return unrelated shapes from different branches.",
        "Do not mix thrown errors and ad hoc error objects without a clear policy."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the response is normalized by a framework adapter immediately after this code.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after every branch returns the same response contract.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-004": {
    "problem": "Business logic is placed directly inside a route handler.",
    [WHYITMATTERS_TEXT]: "Route handlers should coordinate request and response flow; embedded business rules make reuse, testing, and review harder.",
    [RECOMMENDEDFIX_TEXT]: "Move business logic into a service, domain function, or use-case helper, leaving the route handler to validate input, call the service, and return the response.",
    [SAFEFIXORDER_TEXT]: [
        "Identify non-routing decisions inside the handler.",
        "Extract pure business logic first.",
        "Keep request parsing and response formatting in the route handler."
    ],
    "doNotDo": [
        "Do not move request-specific code into the domain service.",
        "Do not change the API contract while extracting business logic."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the handler contains a very small routing-only decision.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after route handling and business behavior have separate ownership.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-005": {
    "problem": "A route handler appears to do too many jobs.",
    [WHYITMATTERS_TEXT]: "Handlers that validate, authorize, transform, query, mutate, and format responses in one place are harder to test and safer to break.",
    [RECOMMENDEDFIX_TEXT]: "Split the handler into clear steps and extract validation, authorization, data access, transformation, or response formatting into focused helpers.",
    [SAFEFIXORDER_TEXT]: [
        "List the jobs performed by the handler.",
        "Extract pure transformation and validation helpers first.",
        "Move data access or mutation logic only after tests or smoke checks pass."
    ],
    "doNotDo": [
        "Do not hide all logic in one vague helper.",
        "Do not change HTTP behavior while only splitting responsibilities."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the handler is short and the detected jobs are trivial framework boilerplate.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the route handler has fewer responsibilities and clearer delegated steps.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-006": {
    "problem": "Raw request input reaches application logic without a clear validation boundary.",
    [WHYITMATTERS_TEXT]: "Unvalidated input creates fragile assumptions about shape, type, required fields, and allowed values.",
    [RECOMMENDEDFIX_TEXT]: "Validate or parse raw input at the boundary before passing it into business logic or data access code.",
    [SAFEFIXORDER_TEXT]: [
        "Identify where raw input is read.",
        "Add schema parsing or explicit validation near the boundary.",
        "Pass only validated typed data downstream."
    ],
    "doNotDo": [
        "Do not rely on TypeScript types alone for runtime input.",
        "Do not spread raw request bodies into domain or database calls."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if validation happens in a documented middleware or wrapper before this code runs.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after raw input is converted into a validated typed shape before use.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-007": {
    "problem": "An API or data boundary is missing schema validation.",
    [WHYITMATTERS_TEXT]: "Without schema validation, malformed data can pass into business logic and fail later in less obvious ways.",
    [RECOMMENDEDFIX_TEXT]: "Add schema validation using the project’s chosen validation approach, then use the parsed result rather than the raw input.",
    [SAFEFIXORDER_TEXT]: [
        "Define the expected request or payload shape.",
        "Validate at the boundary.",
        "Replace downstream raw data usage with the parsed value."
    ],
    "doNotDo": [
        "Do not validate only after data has already been used.",
        "Do not duplicate schema definitions when a shared schema already exists."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when validation is guaranteed by a shared framework layer before the handler runs.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the boundary has explicit schema validation.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-008": {
    "problem": "Database access appears inside UI code.",
    [WHYITMATTERS_TEXT]: "Database calls in UI code blur server/client boundaries, make testing harder, and can create unsafe deployment assumptions.",
    [RECOMMENDEDFIX_TEXT]: "Move database access into a server-side data-access layer, route handler, server action, or service function.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the database call and the UI component using it.",
        "Extract the query or mutation behind a server/data boundary.",
        "Pass only safe typed data into the UI."
    ],
    "doNotDo": [
        "Do not expose database clients or credentials to UI code.",
        "Do not convert broad UI trees to server-side just to hide one database call."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if the file is actually server-only and classified as UI by path or naming convention.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after UI code no longer owns direct database access.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-009": {
    "problem": "API responses use inconsistent shapes.",
    [WHYITMATTERS_TEXT]: "Different response shapes force callers to write fragile branching logic and make errors harder to handle consistently.",
    [RECOMMENDEDFIX_TEXT]: "Standardize API responses around one success and error contract for the route or client wrapper.",
    [SAFEFIXORDER_TEXT]: [
        "Compare all response branches.",
        "Choose the project’s expected response shape.",
        "Normalize each branch without changing status semantics."
    ],
    "doNotDo": [
        "Do not mix plain objects, arrays, strings, and error wrappers from the same endpoint.",
        "Do not silently change client-facing contracts without checking callers."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if a downstream serializer intentionally converts all branches into one shape.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after all branches return a consistent API response contract.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-010": {
    "problem": "An external request does not define a timeout or cancellation path.",
    [WHYITMATTERS_TEXT]: "Requests without timeouts can hang resources, delay user flows, and make incidents harder to recover from.",
    [RECOMMENDEDFIX_TEXT]: "Add a timeout, AbortController, client-level timeout setting, or retry policy appropriate to the external dependency.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the external call.",
        "Add timeout or cancellation behavior near the call wrapper.",
        "Handle timeout failure with a typed error path."
    ],
    "doNotDo": [
        "Do not add endless retries.",
        "Do not use a timeout without handling the timeout failure."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only if a shared HTTP client enforces timeouts centrally.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the external call has a bounded wait and controlled failure path.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-011": {
    "problem": "Mutation method handling is unclear.",
    [WHYITMATTERS_TEXT]: "Unclear create, update, delete, or patch behavior makes side effects harder to review and can cause incorrect client assumptions.",
    [RECOMMENDEDFIX_TEXT]: "Make mutation handling explicit through clear method branches, typed command inputs, or separate functions for distinct mutation behaviors.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the mutation action being performed.",
        "Separate distinct methods or operations clearly.",
        "Return a normalized result for each mutation path."
    ],
    "doNotDo": [
        "Do not hide multiple mutation behaviors behind ambiguous flags.",
        "Do not allow unsupported methods to fall through silently."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when a framework router has already constrained the mutation method before this code.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after mutation method behavior is explicit and controlled.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-012": {
    "problem": "API client logic is repeated across files.",
    [WHYITMATTERS_TEXT]: "Repeated request setup, headers, parsing, and error handling easily drift and create inconsistent API behavior.",
    [RECOMMENDEDFIX_TEXT]: "Extract repeated API client behavior into a shared client wrapper, request helper, or endpoint-specific function.",
    [SAFEFIXORDER_TEXT]: [
        "Find the repeated request logic.",
        "Extract shared setup and error handling first.",
        "Keep endpoint-specific payload and response typing explicit."
    ],
    "doNotDo": [
        "Do not create an over-generic API helper that hides endpoint contracts.",
        "Do not merge unrelated APIs into one unclear abstraction."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the repeated calls are intentionally different despite similar text.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after repeated API client behavior has one clear owner.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-013": {
    "problem": "Data transformation logic is duplicated.",
    [WHYITMATTERS_TEXT]: "Duplicated transformations can drift, causing inconsistent data shapes between UI, API, and storage layers.",
    [RECOMMENDEDFIX_TEXT]: "Extract the repeated transformation into a named mapper, serializer, parser, or formatting helper.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the duplicated transformations have the same business meaning.",
        "Extract a named transformation helper.",
        "Update callers and run tests around affected data shapes."
    ],
    "doNotDo": [
        "Do not combine transformations with different meanings only because they look similar.",
        "Do not hide validation inside a formatter unless that is the project convention."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the duplicated transformation is intentionally local and expected to diverge.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after duplicated transformation logic has a clear shared owner.",
    [CONFIDENCE_FIELD]: "high"
},

  "D-014": {
    "problem": "API error handling is inconsistent.",
    [WHYITMATTERS_TEXT]: "Different error formats or handling paths make clients harder to implement and users receive inconsistent failure behavior.",
    [RECOMMENDEDFIX_TEXT]: "Standardize error handling through a shared error response helper, typed error object, or route-level error policy.",
    [SAFEFIXORDER_TEXT]: [
        "Identify all error branches.",
        "Choose the expected error response shape.",
        "Normalize each branch while preserving useful status codes and messages."
    ],
    "doNotDo": [
        "Do not leak stack traces or internal error details.",
        "Do not convert all errors to the same status when they mean different things."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when a framework-level error boundary normalizes every thrown error consistently.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after API errors follow one clear response policy.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-001": {
    "problem": "A UI component is large enough to be difficult to review, test, and safely change.",
    [WHYITMATTERS_TEXT]: "Oversized components often mix rendering, state, data access, and behavior, which increases regression risk.",
    [RECOMMENDEDFIX_TEXT]: "Split the component by responsibility. Extract presentational sections, pure helpers, hooks, or child components before changing behavior.",
    [SAFEFIXORDER_TEXT]: [
        "Identify visual sections and behavior-heavy areas.",
        "Extract pure presentational pieces first.",
        "Run component or UI tests after each extraction."
    ],
    "doNotDo": [
        "Do not rewrite the component while splitting it.",
        "Do not move state or side effects until the visual extraction is stable."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the component is generated, intentionally static, or a framework-required wrapper.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after the component is smaller and has clearer responsibility boundaries.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-002": {
    "problem": "A UI component performs a direct API call instead of using a clearer data boundary.",
    [WHYITMATTERS_TEXT]: "Direct data access inside components mixes rendering with fetching, making loading, error handling, caching, and testing harder.",
    [RECOMMENDEDFIX_TEXT]: "Move the API call into a server function, route handler, query hook, or data-access helper, then pass typed data into the component.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the API call and returned data shape.",
        "Extract data access into a dedicated boundary.",
        "Keep the component focused on rendering states and interaction."
    ],
    "doNotDo": [
        "Do not hide the fetch in another component without improving the boundary.",
        "Do not remove loading or error handling while moving the call."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the component is intentionally a tiny framework-level data boundary.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the component no longer owns the direct API call.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-003": {
    "problem": "JSX contains complex inline logic that makes the component harder to read and safely change.",
    [WHYITMATTERS_TEXT]: "Dense JSX conditions and calculations hide behavior inside markup and make UI regressions easier to introduce.",
    [RECOMMENDEDFIX_TEXT]: "Extract complex conditions, mapping logic, or formatting decisions into named variables, pure helpers, or smaller child components.",
    [SAFEFIXORDER_TEXT]: [
        "Name the complex condition or derived value first.",
        "Extract repeated or nested JSX into a focused child component.",
        "Verify rendered behavior did not change."
    ],
    "doNotDo": [
        "Do not change rendered behavior while extracting logic.",
        "Do not replace readable JSX with vague helper names."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the inline expression is short, local, and clearer than extraction.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after JSX has clearer named decisions and less nested inline logic.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-004": {
    "problem": "User-facing strings are hardcoded directly in the component.",
    [WHYITMATTERS_TEXT]: "Hardcoded UI text makes localization, reuse, review, and content consistency harder.",
    [RECOMMENDEDFIX_TEXT]: "Move repeated or user-facing strings into a content object, translation layer, constants file, or component props depending on project conventions.",
    [SAFEFIXORDER_TEXT]: [
        "Start with repeated or externally visible labels.",
        "Move text without changing wording.",
        "Verify the rendered UI still shows the same content."
    ],
    "doNotDo": [
        "Do not rewrite product copy during technical extraction.",
        "Do not create a localization abstraction if local constants are enough."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only for tiny static prototypes, test fixtures, or intentionally local one-off labels.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after user-facing strings are managed through the project’s content convention.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-005": {
    "problem": "The component uses hardcoded color values instead of the project design system or theme tokens.",
    [WHYITMATTERS_TEXT]: "Hardcoded colors create inconsistent UI, make dark mode harder, and bypass shared design decisions.",
    [RECOMMENDEDFIX_TEXT]: "Replace raw color values with theme tokens, CSS variables, utility classes, or approved design-system values.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the nearest matching design token.",
        "Replace one color category at a time.",
        "Visually verify normal and alternate themes if available."
    ],
    "doNotDo": [
        "Do not invent new colors without design approval.",
        "Do not break contrast while changing color values."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the color is part of a required external brand asset or generated code.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after hardcoded colors are replaced with approved design tokens or theme values.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-006": {
    "problem": "The component uses excessive inline styles.",
    [WHYITMATTERS_TEXT]: "Inline styles make visual consistency, reuse, responsiveness, and design-system enforcement harder.",
    [RECOMMENDEDFIX_TEXT]: "Move repeated or complex inline styles into CSS classes, design-system components, theme tokens, or style utilities.",
    [SAFEFIXORDER_TEXT]: [
        "Extract repeated inline style objects first.",
        "Replace layout and spacing styles with existing project conventions.",
        "Check the rendered component after each visual change."
    ],
    "doNotDo": [
        "Do not move styles into vague global CSS selectors.",
        "Do not change layout behavior while only removing inline styles."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only for dynamic style values that cannot reasonably be expressed through tokens or classes.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after visual styling follows the project’s styling convention.",
    [CONFIDENCE_FIELD]: "high"
},

  "C-010": {
    "problem": "Inline `any` appears at a public, API, reusable, or repeated TypeScript boundary.",
    [WHYITMATTERS_TEXT]: "Boundary `any` removes type checking where contracts are most likely to drift between callers, services, and response shapes.",
    [RECOMMENDEDFIX_TEXT]: "Replace boundary `any` with a named type, `unknown` plus narrowing, or a validated parser/schema result. Keep unavoidable interop casts local and documented.",
    [SAFEFIXORDER_TEXT]: [
        "Start with exported functions, API helpers, and shared response types.",
        "Introduce the narrowest named type or parser result that matches existing behavior.",
        "Rerun TypeScript and nearby tests before changing local implementation casts."
    ],
    "doNotDo": [
        "Do not replace `any` with a fake broad type that hides the same uncertainty.",
        "Do not widen callers while fixing one boundary."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the `any` is isolated to a generated, fixture, migration, or tightly contained interoperability boundary.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear or downgrade after important boundaries use precise types or validated unknown-to-type narrowing.",
    [CONFIDENCE_FIELD]: "medium"
},

  "C-013": {
    "problem": "Unexplained numeric literals appear in executable logic.",
    [WHYITMATTERS_TEXT]: "Unnamed thresholds, pricing values, retry limits, and scoring numbers are easy to change inconsistently and make business rules harder to review.",
    [RECOMMENDEDFIX_TEXT]: "Extract each meaningful number into a named constant near the owning domain logic, or move related thresholds into a small typed configuration object.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the number represents a domain threshold or repeated behavior rule.",
        "Name the value after the rule it represents, not after the number itself.",
        "Replace one value at a time and rerun nearby tests or the quality scan."
    ],
    "doNotDo": [
        "Do not extract harmless counters, indexes, or generated values.",
        "Do not move unrelated numbers into one vague constants file.",
        "Do not change the numeric value while naming it."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the number is a harmless local counter/index, generated output, a standard protocol/status value, or already owned by a nearby named constant.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after meaningful numeric literals are named or centralized at the correct domain boundary.",
    [CONFIDENCE_FIELD]: "medium"
},

  "B-007": {
    "problem": "An async UI path is missing a loading state.",
    [WHYITMATTERS_TEXT]: "Without a loading state, users may see a blank or frozen interface while data or actions are still in progress.",
    [RECOMMENDEDFIX_TEXT]: "Add an explicit loading state such as a skeleton, spinner, disabled action, progress message, or pending UI branch.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the async operation and when it starts.",
        "Add a visible loading or pending state.",
        "Verify normal, loading, and completed states."
    ],
    "doNotDo": [
        "Do not fake loading with arbitrary timeouts.",
        "Do not hide errors behind the loading state."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the async state is handled by a framework wrapper or parent component.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after users receive clear feedback while async work is pending.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-008": {
    "problem": "An async UI path is missing an error state.",
    [WHYITMATTERS_TEXT]: "Without an error state, failed data loading or failed actions can leave users stuck without recovery guidance.",
    [RECOMMENDEDFIX_TEXT]: "Add an explicit error branch with a clear message and a recovery path such as retry, fallback content, or navigation.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the failure path.",
        "Add a visible error state near the affected UI.",
        "Verify success, loading, empty, and error paths separately."
    ],
    "doNotDo": [
        "Do not swallow errors silently.",
        "Do not show raw technical errors directly to end users."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when errors are handled by a documented parent error boundary or framework route boundary.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the UI has a clear, user-safe failure state.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-009": {
    "problem": "A component contains too many visual sections, making the UI structure hard to scan and maintain.",
    [WHYITMATTERS_TEXT]: "Many unrelated sections in one component hide layout ownership and make visual changes riskier.",
    [RECOMMENDEDFIX_TEXT]: "Split major visual sections into named child components or section components with clear props.",
    [SAFEFIXORDER_TEXT]: [
        "Identify top-level visual sections.",
        "Extract static or low-state sections first.",
        "Keep shared state in the parent until the split is stable."
    ],
    "doNotDo": [
        "Do not split every small element into a component.",
        "Do not move business logic into visual section components unnecessarily."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only for simple static pages where the sections are short and intentionally colocated.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the component has fewer top-level visual responsibilities.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-010": {
    "problem": "Component export style is inconsistent with the surrounding codebase.",
    [WHYITMATTERS_TEXT]: "Inconsistent exports make imports, refactors, tree-shaking assumptions, and component discovery harder.",
    [RECOMMENDEDFIX_TEXT]: "Align the component with the project’s chosen export convention, such as named exports, default exports, or index barrel exports.",
    [SAFEFIXORDER_TEXT]: [
        "Check nearby components for the dominant export style.",
        "Update the component export and affected imports together.",
        "Run typecheck and tests."
    ],
    "doNotDo": [
        "Do not mix default and named exports without a clear convention.",
        "Do not change public package exports without checking consumers."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the file intentionally follows a framework-required export pattern.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the component export matches the project convention.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-011": {
    "problem": "A component is marked as a client component even though it may not need client-side behavior.",
    [WHYITMATTERS_TEXT]: "Unnecessary client components increase bundle size and can move server-safe rendering work into the browser.",
    [RECOMMENDEDFIX_TEXT]: "Remove the client directive when the component does not use state, effects, browser APIs, event handlers, or client-only hooks.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm whether the component uses client-only behavior.",
        "Move interactive child parts into smaller client components if needed.",
        "Remove the client directive from the server-safe parent."
    ],
    "doNotDo": [
        "Do not remove the client directive from components that use hooks or browser APIs.",
        "Do not move server-only code into a client component."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the framework or parent architecture requires this file to remain client-side.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after only genuinely interactive components remain client components.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-012": {
    "problem": "Server-side code appears inside a client component.",
    [WHYITMATTERS_TEXT]: "Mixing server-only behavior into client components can leak secrets, break builds, or force unsafe browser execution.",
    [RECOMMENDEDFIX_TEXT]: "Move server-only logic into a server component, server action, route handler, or backend/data-access module.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the server-only import, API, secret, or filesystem/database access.",
        "Move it behind a server-side boundary.",
        "Pass only safe typed data into the client component."
    ],
    "doNotDo": [
        "Do not expose environment secrets to the browser.",
        "Do not keep database or filesystem access inside client code."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the detected symbol is safe in the browser and the rule matched by name only.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after client components only contain browser-safe logic.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-013": {
    "problem": "Browser-only code appears inside a server component.",
    [WHYITMATTERS_TEXT]: "Browser APIs in server-rendered code can fail during rendering and create hydration or runtime errors.",
    [RECOMMENDEDFIX_TEXT]: "Move browser-only behavior into a client component or guard it behind a safe client-side effect.",
    [SAFEFIXORDER_TEXT]: [
        "Identify the browser API, event behavior, or client-only hook.",
        "Extract that behavior into a small client component.",
        "Keep the parent server component focused on data and markup."
    ],
    "doNotDo": [
        "Do not call window, document, or localStorage during server render.",
        "Do not convert a large server component to client just to fix one browser-only section."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the code is statically unreachable on the server or safely guarded by the framework.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after browser-only behavior lives behind a client boundary.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-014": {
    "problem": "The component contains repeated JSX blocks.",
    [WHYITMATTERS_TEXT]: "Repeated markup increases change cost and makes visual or accessibility fixes easy to apply inconsistently.",
    [RECOMMENDEDFIX_TEXT]: "Extract repeated JSX into a reusable child component, map over data, or create a small render helper when appropriate.",
    [SAFEFIXORDER_TEXT]: [
        "Confirm the repeated blocks are truly the same pattern.",
        "Extract the shared structure without changing rendered output.",
        "Keep differences explicit through props or data."
    ],
    "doNotDo": [
        "Do not force unrelated markup into one abstraction.",
        "Do not create a component with vague prop names."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when repetition is clearer than abstraction because each block has distinct meaning.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after repeated JSX is represented by a clear shared pattern.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-016": {
    "problem": "A component name is unclear or does not communicate its UI responsibility.",
    [WHYITMATTERS_TEXT]: "Unclear names make the component tree harder to navigate and increase the chance of duplicate or misplaced components.",
    [RECOMMENDEDFIX_TEXT]: "Rename the component to describe its role, screen section, or user-facing responsibility.",
    [SAFEFIXORDER_TEXT]: [
        "Identify what the component renders or owns.",
        "Rename the component and file if convention expects matching names.",
        "Update imports and run typecheck."
    ],
    "doNotDo": [
        "Do not use vague names unless they are design-system primitives.",
        "Do not rename public exports without checking consumers."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the name is an accepted design-system primitive or framework convention.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after the component name clearly describes its responsibility.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-017": {
    "problem": "Layout and business behavior are mixed in the same component.",
    [WHYITMATTERS_TEXT]: "Mixing layout with decisions, permissions, data rules, or workflow behavior makes UI changes risky and hard to test.",
    [RECOMMENDEDFIX_TEXT]: "Separate layout/presentation from business behavior by extracting decision logic into hooks, helpers, containers, or server/data boundaries.",
    [SAFEFIXORDER_TEXT]: [
        "Identify business decisions inside the render path.",
        "Extract pure decision logic first.",
        "Keep the layout component focused on structure and display."
    ],
    "doNotDo": [
        "Do not move business logic into another visual component unchanged.",
        "Do not break user-visible behavior while separating concerns."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when the behavior is a small display condition that is clearer inline.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after layout and business behavior have clearer ownership boundaries.",
    [CONFIDENCE_FIELD]: "high"
},

  "B-018": {
    "problem": "Repeated prop patterns suggest the component interface may be too broad or duplicated.",
    [WHYITMATTERS_TEXT]: "Repeated props make components harder to reuse safely and often signal missing composition or a clearer shared data shape.",
    [RECOMMENDEDFIX_TEXT]: "Group related props into a named type, extract a child component, or replace repeated prop sets with composition.",
    [SAFEFIXORDER_TEXT]: [
        "Identify repeated prop groups.",
        "Create a named prop/data shape only when the group has stable meaning.",
        "Update call sites gradually and run typecheck."
    ],
    "doNotDo": [
        "Do not create a generic options object that hides required fields.",
        "Do not group unrelated props only to reduce count."
    ],
    [FALSEPOSITIVEGUIDANCE_TEXT]: "Treat this as a false positive only when repeated props are intentionally explicit for readability or public API stability.",
    [EXPECTEDRESULT_TEXT]: "The finding should disappear after repeated prop patterns are replaced with clearer component composition or typed data shapes.",
    [CONFIDENCE_FIELD]: "high"
},

  "M-001": {
    problem:
      "A source file is large enough to make review, testing, and safe future changes harder.",
    whyItMatters:
      "Large files usually hide multiple responsibilities, which increases regression risk and makes refactoring slower.",
    recommendedFix:
      "Split the file by responsibility. Start with constants, types, pure helpers, parsing logic, rendering logic, or orchestration code before touching behavior-heavy code.",
    safeFixOrder: [
      "Identify the responsibility boundaries inside the file.",
      "Extract constants, types, and pure helper functions first.",
      "Run targeted tests after each extraction before moving behavior-heavy logic.",
    ],
    doNotDo: [
      "Do not rewrite behavior while splitting the file.",
      "Do not move unrelated responsibilities in one commit.",
      "Do not suppress the rule unless the file is generated, vendored, or intentionally centralized.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the file is generated, vendored, or a stable schema/config artifact that should intentionally remain centralized.",
    expectedResult:
      "The finding should disappear or downgrade after the file drops below the configured size threshold and has clearer responsibility boundaries.",
    confidence: "high",
  },

  "M-002": {
    problem:
      "One module exports too many public items, which makes the module act as a broad catch-all surface.",
    whyItMatters:
      "Large export surfaces make ownership unclear, increase accidental coupling, and make downstream changes harder to reason about.",
    recommendedFix:
      "Split exports into focused modules by responsibility, such as types, helpers, components, rules, adapters, or public API entry points.",
    safeFixOrder: [
      "Group the exports by responsibility.",
      "Create focused files or submodules for the largest export groups.",
      "Keep a compatibility barrel temporarily if existing imports need a gradual migration.",
    ],
    doNotDo: [
      "Do not delete exports before checking downstream imports.",
      "Do not create many tiny files without a clear responsibility boundary.",
      "Do not mix export cleanup with behavior changes.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the file is intentionally a stable public barrel or generated API surface.",
    expectedResult:
      "The finding should disappear after the module exposes a smaller, clearer public surface or is marked as an intentional public entry point.",
    confidence: "high",
  },

  "M-003": {
    problem:
      "A source file imports too many dependencies, which suggests broad responsibility or excessive coupling.",
    whyItMatters:
      "Heavy import lists make files harder to understand, test, reuse, and safely change because the file depends on too many areas.",
    recommendedFix:
      "Group the imports by responsibility, then split the file so each extracted unit depends only on what it actually needs.",
    safeFixOrder: [
      "Identify which imports support separate responsibilities.",
      "Extract pure helpers or adapters that use a subset of the imports.",
      "Rerun tests and the quality scan after each extraction.",
    ],
    doNotDo: [
      "Do not hide the issue by creating a barrel that re-exports the same dependency set.",
      "Do not move code only to reduce the number without improving responsibility boundaries.",
      "Do not change runtime behavior while reducing imports.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only for intentional composition roots, generated files, or framework entry points that must wire many dependencies.",
    expectedResult:
      "The finding should disappear or downgrade after the file has fewer imports and clearer dependency boundaries.",
    confidence: "high",
  },

  "M-004": {
    problem:
      "A component appears to mix multiple responsibilities in one place.",
    whyItMatters:
      "Mixed UI, state, data access, formatting, and side-effect logic makes the component harder to test and more likely to break during change.",
    recommendedFix:
      "Separate presentation, state management, data access, and formatting into focused helpers, hooks, child components, or adapters.",
    safeFixOrder: [
      "Extract pure formatting and mapping logic first.",
      "Move data access or side effects into a hook or adapter.",
      "Leave the visual component focused on rendering and user interaction.",
    ],
    doNotDo: [
      "Do not rewrite the component design in one large commit.",
      "Do not move state blindly without preserving behavior.",
      "Do not extract code that only makes the flow harder to read.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the component is intentionally small, stable, and the detected responsibilities are trivial.",
    expectedResult:
      "The finding should disappear after the component has clearer boundaries between rendering, state, data, and helper logic.",
    confidence: "high",
  },

  "M-005": {
    problem:
      "A function or code path has high branching complexity.",
    whyItMatters:
      "Many branches make behavior harder to reason about, test completely, and safely modify without missing an edge case.",
    recommendedFix:
      "Reduce branching by extracting decision helpers, using guard clauses, simplifying conditions, or separating independent cases into focused functions.",
    safeFixOrder: [
      "Add or confirm tests for the existing branches before refactoring.",
      "Extract repeated or independent conditions into named helpers.",
      "Use guard clauses to reduce nested decision paths.",
    ],
    doNotDo: [
      "Do not simplify branches without tests for important cases.",
      "Do not replace clear branches with clever but unreadable expressions.",
      "Do not combine behavior changes with complexity cleanup.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the branching represents a stable, explicit decision table and is already well tested.",
    expectedResult:
      "The finding should disappear or downgrade after the branch count is reduced or the decision logic is isolated and easier to test.",
    confidence: "high",
  },

  "M-006": {
    problem:
      "The code contains deeply nested logic.",
    whyItMatters:
      "Deep nesting hides the main path, makes edge cases harder to see, and increases the risk of changing the wrong condition.",
    recommendedFix:
      "Flatten the logic using guard clauses, early returns, extracted helpers, or smaller functions with clear names.",
    safeFixOrder: [
      "Identify the main happy path and the exceptional paths.",
      "Convert obvious exceptional paths into guard clauses.",
      "Extract nested blocks into named helper functions when they represent separate decisions.",
    ],
    doNotDo: [
      "Do not flatten logic by changing behavior.",
      "Do not replace readable nesting with dense boolean expressions.",
      "Do not refactor several nested areas at once without tests.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the nesting is shallow in practice, generated, or required by a framework pattern.",
    expectedResult:
      "The finding should disappear after the nested control flow is flatter and the main path is easier to follow.",
    confidence: "high",
  },

  "M-008": {
    problem:
      "Repeated literal blocks appear in the code.",
    whyItMatters:
      "Repeated literals make changes error-prone because one copy can be updated while another stays stale.",
    recommendedFix:
      "Extract repeated literal values or repeated object blocks into named constants, builders, fixtures, or configuration structures.",
    safeFixOrder: [
      "Confirm the repeated literals mean the same thing in each location.",
      "Extract the shared value into a named constant or helper.",
      "Keep separate literals only when they intentionally represent different concepts.",
    ],
    doNotDo: [
      "Do not merge literals that only look similar but mean different things.",
      "Do not create vague names like commonValue or sharedConfig.",
      "Do not extract test data in a way that makes individual test intent unclear.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when duplication is intentional test data, generated content, or separate domain values that should not share a constant.",
    expectedResult:
      "The finding should disappear after truly repeated literals are centralized with clear names or intentionally left separate with a defensible reason.",
    confidence: "high",
  },

  "M-009": {
    problem:
      "A boolean flag argument appears to control multiple behavior paths inside a function.",
    whyItMatters:
      "Boolean flags often hide two responsibilities in one function and make call sites unclear because true or false does not explain intent.",
    recommendedFix:
      "Replace the boolean flag with separate named functions, an options object with a descriptive field, or a small strategy/variant where appropriate.",
    safeFixOrder: [
      "Find the call sites and confirm what true and false mean.",
      "Create named functions or an options object that expresses the intent.",
      "Migrate call sites one by one and keep behavior unchanged.",
    ],
    doNotDo: [
      "Do not rename the boolean without improving the call-site meaning.",
      "Do not introduce a complex abstraction for a simple two-path case.",
      "Do not change both branches while refactoring the function shape.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the boolean is a simple data value, not a behavior selector.",
    expectedResult:
      "The finding should disappear after the call site communicates intent without relying on an unexplained boolean flag.",
    confidence: "high",
  },

  "M-010": {
    problem:
      "A barrel file exports too much from one place.",
    whyItMatters:
      "Overloaded barrel files hide dependency boundaries, increase accidental imports, and make package ownership harder to understand.",
    recommendedFix:
      "Split the barrel into focused public entry points or reduce it to the stable API that consumers are intended to use.",
    safeFixOrder: [
      "Separate internal exports from public exports.",
      "Create focused entry points by responsibility or package area.",
      "Update imports gradually so consumers depend on the intended surface.",
    ],
    doNotDo: [
      "Do not export every internal file just for convenience.",
      "Do not break public imports without a migration path.",
      "Do not use a barrel to hide excessive coupling.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the barrel is intentionally the stable public API and its exported surface is reviewed.",
    expectedResult:
      "The finding should disappear after the barrel exposes a smaller, intentional public surface or is split into focused entry points.",
    confidence: "high",
  },

  "T-001": {
    problem:
      "Production code is not matched to a focused test, so future changes have weaker regression protection.",
    whyItMatters:
      "Untested production behavior can break silently during refactoring, dependency upgrades, or feature changes.",
    recommendedFix:
      "Add a focused test beside the production file or in the matching test directory. Cover the exported behavior first, then rerun the scan to confirm the file is matched to a test.",
    safeFixOrder: [
      "Start with the first production file listed in the examples.",
      "Test the exported behavior or user-visible behavior before testing internal details.",
      "Rerun procli quality and the project test command after adding the test.",
    ],
    doNotDo: [
      "Do not add empty smoke tests only to satisfy the scanner.",
      "Do not test private implementation details when the exported behavior can be tested.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the file is generated, framework-owned, or intentionally excluded from test coverage by project policy.",
    expectedResult:
      "The test coverage finding should disappear after the production file has a matching useful test.",
    confidence: "high",
  },

  "T-012": {
    problem:
      "package.json does not expose a test script, so contributors and CI do not have a predictable way to run tests.",
    whyItMatters:
      "Without a standard test command, quality checks become inconsistent and regressions are easier to miss.",
    recommendedFix:
      "Add a package.json test script that runs the project test runner. If the project has no tests yet, add the first useful test and wire the script to it instead of using a placeholder.",
    safeFixOrder: [
      "Check which test runner is already installed or intended for the project.",
      "Add a real test script that runs that test runner.",
      "Run npm test or the equivalent package-manager command to verify it works.",
    ],
    doNotDo: [
      "Do not add a fake script that only echoes a message.",
      "Do not mark the script as passing when no meaningful tests are executed.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the package is intentionally not testable and another documented workspace-level command runs its tests.",
    expectedResult:
      "The finding should disappear after package.json exposes a working test script.",
    confidence: "high",
  },

  "G-009": {
    problem:
      "package.json is missing a stable package name, so tooling and reports cannot clearly identify the project or workspace package.",
    whyItMatters:
      "Unnamed packages make monorepo reports, dependency tooling, publishing checks, and generated diagnostics harder to trace.",
    recommendedFix:
      "Add a stable package name to package.json so reports, workspace tooling, and package metadata identify the project consistently.",
    safeFixOrder: [
      "Choose a lowercase package name that matches the project or workspace package.",
      "Add the name field to package.json.",
      "Rerun the quality scan to confirm the metadata finding is gone.",
    ],
    doNotDo: [
      "Do not use a temporary or misleading package name.",
      "Do not rename published packages without checking release impact.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the package.json is a generated fixture or intentionally anonymous test artifact.",
    expectedResult:
      "The package metadata finding should disappear after package.json has a stable name.",
    confidence: "high",
  },

  "A-001": {
    problem:
      "The project is missing a root README, so new contributors do not have a clear entry point.",
    whyItMatters:
      "Missing setup and operating instructions make onboarding, review, troubleshooting, and safe handover slower.",
    recommendedFix:
      "Add a root README.md with the project purpose, install command, dev command, test/check command, build command, required environment variables, and main source folders.",
    safeFixOrder: [
      "Document the project purpose and main commands first.",
      "Add environment and folder notes only after the core commands are accurate.",
      "Run the documented commands to verify the README is not misleading.",
    ],
    doNotDo: [
      "Do not write a generic README that does not match the actual project.",
      "Do not document commands that are not present in package.json.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if documentation intentionally lives in another root-level file and the project policy allows that.",
    expectedResult:
      "The README finding should disappear after a useful root README.md is added.",
    confidence: "high",
  },

  "A-002": {
    problem:
      "The project is missing a root .gitignore, so local, generated, or sensitive files may be committed accidentally.",
    whyItMatters:
      "A weak repository boundary can pollute commits with build output, caches, logs, dependencies, or local environment files.",
    recommendedFix:
      "Add a root .gitignore that excludes dependency folders, build outputs, caches, logs, local environment files, editor folders, and operating-system files.",
    safeFixOrder: [
      "Add ignores for dependencies, build output, caches, logs, and environment files.",
      "Check git status for already-tracked generated files.",
      "Remove tracked artifacts only when you are sure they are not intended source files.",
    ],
    doNotDo: [
      "Do not ignore real source folders.",
      "Do not leave local environment files unprotected.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the repository intentionally uses another enforced ignore mechanism.",
    expectedResult:
      "The .gitignore finding should disappear after a root .gitignore is added.",
    confidence: "high",
  },

  "A-005": {
    problem:
      "package.json does not expose a complete predictable command set for development and validation.",
    whyItMatters:
      "Missing lifecycle scripts make local checks and CI behavior inconsistent across contributors.",
    recommendedFix:
      "Add predictable package scripts for the project lifecycle, such as dev, build, test, typecheck, lint, and check when the matching tools exist.",
    safeFixOrder: [
      "Add scripts only for tools that are actually installed or intentionally used.",
      "Make check run the strongest available validation chain.",
      "Run each new script once before committing.",
    ],
    doNotDo: [
      "Do not add scripts that call missing tools.",
      "Do not make check skip typecheck or tests when those tools exist.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if scripts are intentionally managed at a parent workspace level and documented there.",
    expectedResult:
      "The project script finding should disappear after package.json exposes the expected lifecycle commands.",
    confidence: "high",
  },

  "E-001": {
    problem:
      "The code uses explicit any, which removes TypeScript's ability to protect that boundary.",
    whyItMatters:
      "any can hide broken assumptions, invalid data shapes, unsafe API responses, and refactor regressions.",
    recommendedFix:
      "Replace explicit any with the narrowest useful type. Use unknown at untrusted boundaries, validate or narrow it, and define a named interface or type for stable data shapes.",
    safeFixOrder: [
      "Start with public exports, API/data boundaries, and shared utilities before local temporary code.",
      "Replace any with unknown when the value is untrusted.",
      "Add narrowing, validation, or a named type before using the value.",
    ],
    doNotDo: [
      "Do not replace any with unknown without narrowing before use.",
      "Do not use broad Record<string, unknown> when a stable shape is known.",
      "Do not hide the issue with double casts.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the any is required by a third-party type boundary and is isolated with a clear wrapper.",
    expectedResult:
      "The explicit-any finding should disappear after the unsafe type is replaced with a safer explicit contract.",
    confidence: "high",
  },

  "E-002": {
    problem:
      "unknown is used without a clear narrowing step before the value is consumed.",
    whyItMatters:
      "unknown is safer than any only when the code validates or narrows it before use; otherwise the unsafe boundary is only delayed.",
    recommendedFix:
      "Add an explicit narrowing step before using the unknown value. Use type guards, schema validation, typeof checks, Array.isArray checks, or discriminated checks depending on the data shape.",
    safeFixOrder: [
      "Identify where the unknown value first enters the code.",
      "Add the smallest useful runtime check or type guard at that boundary.",
      "Use the narrowed value after the check and rerun TypeScript.",
    ],
    doNotDo: [
      "Do not cast unknown directly to a concrete type without validation.",
      "Do not replace unknown with any to silence the rule.",
      "Do not duplicate ad-hoc checks when a shared guard would be clearer.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if narrowing happens through a helper the detector cannot currently follow.",
    expectedResult:
      "The finding should disappear after the unknown value is narrowed before use.",
    confidence: "high",
  },

  "E-003": {
    problem:
      "A type assertion is used without evidence that the value was validated first.",
    whyItMatters:
      "Unchecked assertions can make TypeScript trust data that may be wrong at runtime, especially API responses, storage values, and external inputs.",
    recommendedFix:
      "Replace the assertion with validation or move the assertion behind a narrow trusted boundary. Use a guard, schema parser, or explicit runtime check before treating the value as the asserted type.",
    safeFixOrder: [
      "Find the source of the asserted value.",
      "Add validation before the assertion or remove the assertion if inference can work.",
      "Keep any unavoidable assertion inside a small wrapper with a clear contract.",
    ],
    doNotDo: [
      "Do not stack assertions such as unknown as SomeType without validation.",
      "Do not assert external data directly into domain types.",
      "Do not hide the issue with a broader type.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the value is already validated immediately before the assertion and the detector missed that relationship.",
    expectedResult:
      "The assertion finding should disappear after the value is validated, narrowed, or no longer asserted unsafely.",
    confidence: "high",
  },

  "E-004": {
    problem:
      "An API or data response is consumed without a clear typed contract.",
    whyItMatters:
      "Untyped response data can spread incorrect assumptions through the app and turn integration changes into runtime failures.",
    recommendedFix:
      "Define the expected response type and validate or narrow the response before use. Keep the API boundary explicit instead of letting untyped JSON flow into the application.",
    safeFixOrder: [
      "Identify the API/data call and the expected response shape.",
      "Create a named response type or schema.",
      "Parse, validate, or narrow the response before passing it to UI or domain logic.",
    ],
    doNotDo: [
      "Do not cast raw JSON directly to a domain type.",
      "Do not let response.data or await response.json() flow as any.",
      "Do not duplicate response shapes inline across multiple files.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the response is validated by a typed client or generated SDK that the scanner cannot infer.",
    expectedResult:
      "The finding should disappear after the API/data boundary exposes a typed and validated response contract.",
    confidence: "high",
  },

  "E-005": {
    problem:
      "Similar inline type shapes are repeated instead of being modeled as a shared contract.",
    whyItMatters:
      "Duplicate type shapes drift over time and make refactors risky because the same concept is edited in several places.",
    recommendedFix:
      "Extract the repeated shape into a named type or interface when it represents the same concept. Keep local inline types only when they are genuinely different and private.",
    safeFixOrder: [
      "Compare the repeated shapes to confirm they represent the same concept.",
      "Extract a named type close to the owning domain or module.",
      "Replace the duplicate inline shapes one by one and rerun TypeScript.",
    ],
    doNotDo: [
      "Do not create a global shared type for unrelated shapes just because they look similar.",
      "Do not over-generalize the type with optional fields to satisfy every caller.",
      "Do not move domain-specific types into a vague common folder without ownership.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when the repeated shapes are intentionally separate contracts with different ownership or lifecycle.",
    expectedResult:
      "The duplicate inline type finding should disappear after shared concepts use one named contract.",
    confidence: "high",
  },

  "E-008": {
    problem:
      "strictNullChecks is disabled or not guaranteed in the active TypeScript configuration.",
    whyItMatters:
      "Without strict null checks, null and undefined can reach code paths the compiler would otherwise protect.",
    recommendedFix:
      "Enable strictNullChecks directly or through strict mode, then fix nullability errors with explicit checks, defaults, or more accurate types.",
    safeFixOrder: [
      "Confirm which tsconfig applies to the scanned files.",
      "Enable strictNullChecks or strict mode.",
      "Fix errors by narrowing nullable values instead of suppressing them.",
    ],
    doNotDo: [
      "Do not silence nullability errors with non-null assertions everywhere.",
      "Do not weaken types to avoid fixing real nullable paths.",
      "Do not change generated or vendored files.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if strictNullChecks is inherited from an extended tsconfig the scanner did not resolve.",
    expectedResult:
      "The finding should disappear after the active TypeScript config guarantees strict null checking.",
    confidence: "high",
  },

  "E-009": {
    problem:
      "Optional chaining appears repeatedly in a way that may hide an unclear or unstable data shape.",
    whyItMatters:
      "Excessive optional chaining can mask missing required data and make failures appear later as empty UI, skipped logic, or silent defaults.",
    recommendedFix:
      "Clarify the data contract. Validate the value once near the boundary, then use a narrowed object instead of repeatedly chaining through uncertain structure.",
    safeFixOrder: [
      "Find the source object being chained repeatedly.",
      "Decide which fields are truly optional and which should be required.",
      "Add one boundary check or normalization step before the value is used deeply.",
    ],
    doNotDo: [
      "Do not replace every optional chain with non-null assertions.",
      "Do not hide missing required data behind empty string or zero defaults.",
      "Do not leave unclear API response shapes unmodeled.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when the object is intentionally partial and the optional paths are part of the domain model.",
    expectedResult:
      "The finding should disappear or reduce after optional access is replaced with a clearer normalized or narrowed data contract.",
    confidence: "medium",
  },

  "E-010": {
    problem:
      "A non-null assertion tells TypeScript to ignore a possible null or undefined value.",
    whyItMatters:
      "Non-null assertions can turn real missing-data states into runtime crashes because the compiler is no longer allowed to protect that path.",
    recommendedFix:
      "Replace the non-null assertion with an explicit guard, default, invariant check, or better type that proves the value exists before use.",
    safeFixOrder: [
      "Check why the value can be null or undefined.",
      "Add a guard or invariant at the closest safe boundary.",
      "Remove the non-null assertion and rerun TypeScript.",
    ],
    doNotDo: [
      "Do not replace one non-null assertion with a type assertion.",
      "Do not add a fake default if missing data should stop the flow.",
      "Do not ignore nullable data from external sources.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when framework lifecycle guarantees the value exists and that guarantee is documented nearby.",
    expectedResult:
      "The non-null assertion finding should disappear after the code proves the value exists before use.",
    confidence: "high",
  },

  "E-011": {
    problem:
      "A type-only import is not using the explicit type import form.",
    whyItMatters:
      "Mixing type imports with runtime imports can make module boundaries less clear and may affect emitted code or bundler behavior in stricter setups.",
    recommendedFix:
      "Change imports that are used only as types to import type. Keep runtime values in normal imports.",
    safeFixOrder: [
      "Confirm the imported symbol is used only in type positions.",
      "Convert it to import type or split mixed imports into runtime and type imports.",
      "Run TypeScript and tests to confirm behavior is unchanged.",
    ],
    doNotDo: [
      "Do not convert runtime values to import type.",
      "Do not combine unrelated import cleanup with behavior changes.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the symbol is used at runtime and the detector missed that usage.",
    expectedResult:
      "The finding should disappear after type-only symbols use explicit type imports.",
    confidence: "high",
  },

  "E-012": {
    problem:
      "A generic fallback type is broad enough to weaken the contract it is supposed to protect.",
    whyItMatters:
      "Unsafe generic defaults can make callers appear typed while still allowing invalid or overly broad values through.",
    recommendedFix:
      "Replace the fallback with a constrained generic, a safer default, or an overload that preserves the real expected shape.",
    safeFixOrder: [
      "Find where the generic fallback is declared.",
      "Decide the narrowest safe constraint or default.",
      "Update callers and rerun TypeScript to catch real contract gaps.",
    ],
    doNotDo: [
      "Do not use any as a generic default.",
      "Do not use broad object or Record types when the shape is known.",
      "Do not weaken caller types to avoid fixing the generic contract.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the generic is intentionally open-ended and isolated at a library boundary.",
    expectedResult:
      "The finding should disappear after the generic fallback preserves a meaningful type contract.",
    confidence: "high",
  },

  "E-014": {
    problem:
      "A TypeScript error is suppressed, which can hide a real type or runtime problem.",
    whyItMatters:
      "Suppression comments can become permanent blind spots and allow unsafe changes to pass review and CI.",
    recommendedFix:
      "Remove the suppression by fixing the underlying type error. If the suppression is unavoidable, add a narrow reason and keep it close to the smallest affected line.",
    safeFixOrder: [
      "Run TypeScript to see the suppressed error if possible.",
      "Fix the real type issue with a better contract, guard, or dependency type.",
      "Keep only justified suppressions with clear ownership and reason.",
    ],
    doNotDo: [
      "Do not use suppression comments as a normal typing strategy.",
      "Do not widen nearby types to any just to remove the compiler error.",
      "Do not leave suppressions without an explanation.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the comment is inside generated, vendored, or intentionally excluded code.",
    expectedResult:
      "The suppression finding should disappear after the underlying type issue is fixed or the suppression is properly justified.",
    confidence: "high",
  },

  "E-015": {
    problem:
      "A ts-ignore style suppression is missing a useful reason.",
    whyItMatters:
      "Without a reason, reviewers cannot tell whether the ignored error is temporary, safe, or hiding a real defect.",
    recommendedFix:
      "Replace the suppression with a real type fix. If it must remain, use a safer directive with a specific reason and keep it scoped to one line.",
    safeFixOrder: [
      "Try to remove the suppression by fixing the type error.",
      "If it must remain, write the exact reason and owner.",
      "Add a follow-up task if the suppression depends on an external type limitation.",
    ],
    doNotDo: [
      "Do not leave bare ts-ignore comments.",
      "Do not suppress multiple lines when one line is enough.",
      "Do not use suppression to avoid modeling a known type.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the suppression already has a clear reason but the detector did not recognize it.",
    expectedResult:
      "The finding should disappear after the suppression is removed or documented with a specific reason.",
    confidence: "high",
  },

  "E-016": {
    problem:
      "Type declarations are mixed into implementation code in a way that can blur module responsibility.",
    whyItMatters:
      "Large implementation files with embedded type modeling are harder to scan, reuse, and refactor safely.",
    recommendedFix:
      "Move stable shared type declarations to a nearby types file or a clearly owned domain module. Keep local private types only when they support one small implementation.",
    safeFixOrder: [
      "Identify which types are reused or conceptually owned outside the implementation.",
      "Move only stable shared types first.",
      "Update imports and run TypeScript before moving more.",
    ],
    doNotDo: [
      "Do not extract every small local helper type automatically.",
      "Do not create a dumping-ground types file with unclear ownership.",
      "Do not change runtime behavior while moving types.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when the types are private to a small focused implementation and extraction would reduce clarity.",
    expectedResult:
      "The finding should disappear or reduce after shared type modeling is separated from behavior-heavy implementation.",
    confidence: "medium",
  },

  "E-017": {
    problem:
      "A broad Record type is used where a more specific object shape would be safer.",
    whyItMatters:
      "Broad Record types hide required fields, allow misspelled keys, and make refactors less reliable.",
    recommendedFix:
      "Replace broad Record usage with a named interface, mapped type, or narrower key/value contract that reflects the actual shape.",
    safeFixOrder: [
      "Find the real keys and values the code expects.",
      "Define a narrower type or interface.",
      "Keep broad Record only at truly dynamic dictionary boundaries.",
    ],
    doNotDo: [
      "Do not use Record<string, unknown> as a substitute for domain modeling.",
      "Do not make every property optional to avoid fixing call sites.",
      "Do not overfit the type to one temporary example if the object is truly dynamic.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when the value is genuinely a dynamic dictionary and all access is safely narrowed.",
    expectedResult:
      "The finding should disappear after the broad Record is replaced with a more meaningful contract or isolated at a dynamic boundary.",
    confidence: "high",
  },

  "E-018": {
    problem:
      "A union type is modeled weakly, making states or variants harder for TypeScript to distinguish.",
    whyItMatters:
      "Weak unions can allow invalid combinations of fields and force callers to rely on fragile checks instead of compiler-backed narrowing.",
    recommendedFix:
      "Use a discriminated union or a clearer variant model. Give each state a stable discriminator and only the fields valid for that state.",
    safeFixOrder: [
      "List the real states or variants represented by the type.",
      "Add a discriminator such as type, status, or kind.",
      "Update callers to narrow by the discriminator instead of checking unrelated fields.",
    ],
    doNotDo: [
      "Do not model separate states as one object with many optional fields.",
      "Do not use string unions without connecting them to the corresponding payload shape.",
      "Do not weaken narrowing with broad casts.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the union is intentionally loose at an external boundary and validated before internal use.",
    expectedResult:
      "The finding should disappear after variants are modeled with a discriminated union or equivalent clear state contract.",
    confidence: "high",
  },

  "E-006": {
    problem:
      "TypeScript strict mode is disabled or incomplete, so the compiler is not enforcing the strongest safety checks.",
    whyItMatters:
      "Weak compiler settings allow unsafe null handling, implicit assumptions, and type gaps to survive until runtime.",
    recommendedFix:
      "Enable strict TypeScript settings deliberately. Start with strict: true in tsconfig, then fix the resulting errors in small batches instead of weakening the compiler again.",
    safeFixOrder: [
      "Inspect the active tsconfig used by the project.",
      "Enable strict mode or document the exact strictness gap.",
      "Fix compiler errors by adding real types and narrowing unsafe values.",
    ],
    doNotDo: [
      "Do not enable strict mode and then bypass errors with any or ts-ignore.",
      "Do not change generated or vendored files to satisfy strict mode.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if strictness is inherited from another tsconfig that the scanner did not resolve.",
    expectedResult:
      "The strict-mode finding should disappear after the active TypeScript config enforces strict checking.",
    confidence: "high",
  },

  "E-007": {
    problem:
      "noImplicitAny is disabled or not guaranteed, so TypeScript may allow untyped values to enter the code silently.",
    whyItMatters:
      "Implicit any weakens public contracts and can let invalid data pass through functions without compiler feedback.",
    recommendedFix:
      "Enable noImplicitAny directly or through strict mode, then add explicit parameter and return types where the compiler reports implicit any.",
    safeFixOrder: [
      "Confirm which tsconfig applies to the scanned source files.",
      "Enable noImplicitAny or strict mode.",
      "Fix reported implicit-any errors with explicit types or safe generic constraints.",
    ],
    doNotDo: [
      "Do not silence implicit-any errors with explicit any.",
      "Do not weaken the tsconfig to avoid fixing public contracts.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if noImplicitAny is inherited from an extended tsconfig that the scanner did not detect.",
    expectedResult:
      "The noImplicitAny finding should disappear after the active TypeScript configuration guarantees the setting.",
    confidence: "high",
  },

  "E-013": {
    problem:
      "A public or exported function is missing explicit parameter or return types.",
    whyItMatters:
      "Implicit public contracts can change accidentally when implementation details change, causing downstream breakage.",
    recommendedFix:
      "Add explicit parameter and return types to the exported function or public callback. Keep the implementation unchanged and verify TypeScript still passes.",
    safeFixOrder: [
      "Start with exported functions and public callbacks.",
      "Add the narrowest accurate return type without changing behavior.",
      "Run typecheck to confirm the public contract is valid.",
    ],
    doNotDo: [
      "Do not use any just to satisfy the explicit type requirement.",
      "Do not change runtime behavior while adding types.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the function is not part of a public/exported contract or framework typing already supplies the full contract safely.",
    expectedResult:
      "The finding should disappear after the public function has explicit parameter and return types.",
    confidence: "high",
  },

  "B-015": {
    problem:
      "A UI element has an accessibility risk that may block keyboard, screen reader, or assistive technology users.",
    whyItMatters:
      "Accessibility gaps can make user flows unusable and often indicate fragile UI semantics.",
    recommendedFix:
      "Replace fragile JSX with semantic HTML where possible. Add the missing accessible name, label, role, keyboard support, or control attribute shown by the finding.",
    safeFixOrder: [
      "Prefer semantic HTML before adding ARIA.",
      "Add accessible names or labels where the action is not clear.",
      "Verify the element works with keyboard navigation and screen readers where practical.",
    ],
    doNotDo: [
      "Do not add ARIA roles that conflict with native semantics.",
      "Do not hide visible text only to satisfy the scanner.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the element receives an accessible name through a pattern the scanner cannot resolve.",
    expectedResult:
      "The accessibility finding should disappear after the element exposes a clear accessible interaction contract.",
    confidence: "high",
  },

  "D-015": {
    problem:
      "An API or data boundary returns an unclear result shape, so callers cannot reliably handle success, failure, or empty states.",
    whyItMatters:
      "Ambiguous result contracts cause duplicated checks, missed error handling, and fragile UI or service logic.",
    recommendedFix:
      "Return a clear typed result contract from the API/data boundary, such as a discriminated union with success and error cases, or a named response type with explicit nullable fields.",
    safeFixOrder: [
      "Identify the boundary function or route that returns unclear data.",
      "Define the success, empty, and error shapes explicitly.",
      "Update callers to handle each result case deliberately.",
    ],
    doNotDo: [
      "Do not return mixed shapes from the same boundary.",
      "Do not hide failed states inside null, undefined, or broad objects.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if a framework or schema layer already enforces the response contract and the scanner cannot see it.",
    expectedResult:
      "The unclear-result finding should disappear after the boundary exposes a stable typed result contract.",
    confidence: "high",
  },

  "P-001": {
    problem:
      "A client component fetches data inside useEffect, creating avoidable loading, duplication, or hydration complexity.",
    whyItMatters:
      "Client-side fetch effects can delay rendering, duplicate requests, and scatter data-loading logic across UI components.",
    recommendedFix:
      "Move the data fetch to a server component, route loader, framework data function, or shared query layer when possible. Keep useEffect for browser-only side effects, not primary page data loading.",
    safeFixOrder: [
      "Confirm whether the data is needed for initial render.",
      "Move initial data loading to the server or route-level boundary when supported.",
      "Keep client fetching only for user-triggered refreshes or browser-only behavior.",
    ],
    doNotDo: [
      "Do not move browser-only APIs into server code.",
      "Do not remove loading and error states without replacing them at the new boundary.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the fetch is intentionally browser-only or user-triggered after initial render.",
    expectedResult:
      "The client-fetch finding should disappear after primary data loading moves out of useEffect or is clearly browser-only.",
    confidence: "medium",
  },

  "U-014": {
    problem:
      "An async UI path is missing a loading, empty, or fallback state.",
    whyItMatters:
      "Users can see blank screens, confusing delays, or unclear outcomes when async data is slow or empty.",
    recommendedFix:
      "Add explicit loading and empty states near the async UI boundary. Show what is happening, what happens when no data exists, and how errors or retries are handled where relevant.",
    safeFixOrder: [
      "Identify the async data boundary used by the UI.",
      "Add a loading state before data is available.",
      "Add an empty state for successful responses with no useful data.",
    ],
    doNotDo: [
      "Do not show a permanent spinner when the request fails.",
      "Do not treat empty data as an error unless the product flow requires it.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the framework route, suspense boundary, or parent component already provides the loading and empty states.",
    expectedResult:
      "The async UI finding should disappear after the component exposes clear loading and empty behavior.",
    confidence: "medium",
  },

  "X-004": {
    problem:
      "A source file appears disconnected from the project import graph.",
    whyItMatters:
      "Disconnected code may be dead, stale, untested, or not reached by normal application flow.",
    recommendedFix:
      "Decide whether the file is a real entry point or dead code. If it is used, connect it through the intended import or route path; otherwise remove it.",
    safeFixOrder: [
      "Check whether the file is meant to be a route, entry point, script, or public module.",
      "If it is used, connect it through the expected import or framework convention.",
      "If it is unused, delete it with a focused commit.",
    ],
    doNotDo: [
      "Do not import the file artificially only to silence the scanner.",
      "Do not delete it before confirming it is not a framework entry point.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only if the file is loaded by framework convention, runtime config, or tooling that the scanner cannot currently model.",
    expectedResult:
      "The orphan-file finding should disappear after the file is connected through a real entry path or removed.",
    confidence: "medium",
  },

  // C-001 through C-005, C-009 and C-011 detect correctly but reported nothing
  // until `makeFinding` began emitting the fields the report contract requires.
  // They need guidance now that their findings reach a reader.
  "C-001": {
    problem: "A TODO or FIXME comment is still in committed source.",
    whyItMatters:
      "An in-code TODO has no owner, no due date and no visibility outside the file, so the work it describes is easy to lose.",
    recommendedFix:
      "Either do the work the comment describes, or move it to a tracked issue and delete the comment.",
    safeFixOrder: [
      "Read the comment and decide whether the work is still needed.",
      "If it is, open an issue with an owner and reference it or remove the comment.",
      "If it is not, delete the comment.",
    ],
    doNotDo: [
      "Do not reword the comment to avoid the keyword.",
      "Do not do the described work as part of an unrelated change.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when the keyword appears inside sample text, documentation of the convention itself, or a fixture.",
    expectedResult:
      "The finding disappears once the comment is resolved or tracked elsewhere.",
    confidence: "high",
  },

  "C-002": {
    problem: "Code has been commented out rather than deleted.",
    whyItMatters:
      "Commented-out code goes stale immediately: it is never compiled, never tested and never refactored with the code around it, but it still has to be read.",
    recommendedFix:
      "Delete the commented-out block. Version control already holds the previous version.",
    safeFixOrder: [
      "Confirm the block is disabled code rather than an explanatory comment.",
      "Delete the block.",
      "If it was disabled deliberately, restore it as real code behind a flag instead.",
    ],
    doNotDo: [
      "Do not keep it 'for reference' — that is what history is for.",
      "Do not re-enable it without checking it still compiles against current code.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when the comment is documentation showing example usage rather than a disabled implementation.",
    expectedResult: "The finding disappears once the disabled block is removed.",
    confidence: "medium",
  },

  "C-003": {
    problem: "Console logging appears in source that is not a script or entry point.",
    whyItMatters:
      "Ad-hoc console output bypasses whatever logging strategy the project has, ships to production by default, and can leak values into browser consoles or server logs.",
    recommendedFix:
      "Remove the call, or replace it with the project's logger at an appropriate level.",
    safeFixOrder: [
      "Decide whether the message has diagnostic value beyond the moment it was added.",
      "If it does, route it through the project's logging utility.",
      "If it does not, delete it.",
    ],
    doNotDo: [
      "Do not leave logging that prints request bodies, tokens or user records.",
      "Do not replace one console call with another under a different name.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive in CLI entry points, build scripts and dev-only tooling, where console output is the interface.",
    expectedResult: "The finding disappears once logging goes through one deliberate path.",
    confidence: "high",
  },

  "C-004": {
    problem: "A `debugger` statement is still in committed source.",
    whyItMatters:
      "A debugger statement halts execution whenever devtools are open. On a shipped path it is a user-visible freeze, and it is trivially avoidable.",
    recommendedFix: "Remove the debugger statement from the source file.",
    safeFixOrder: [
      "Confirm it is a statement rather than the word appearing in a string.",
      "Delete the statement.",
      "Rerun the affected path and confirm it no longer halts.",
    ],
    doNotDo: [
      "Do not guard it behind an environment check — remove it.",
      "Do not leave it in code that ships to a browser.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the token appears inside a string literal or a comment.",
    expectedResult: "The finding disappears once the statement is removed.",
    confidence: "high",
  },

  "C-005": {
    problem: "A component file is large enough that it is likely doing several jobs.",
    whyItMatters:
      "A component holding rendering, data access and state transitions at once cannot be reviewed, tested or reused in parts, and every change to it risks the others.",
    recommendedFix:
      "Extract the parts with independent reasons to change — data access into a hook or service, presentational sections into child components.",
    safeFixOrder: [
      "Identify the distinct responsibilities in the file.",
      "Extract one at a time, keeping behaviour identical.",
      "Rerun the component's tests after each extraction.",
    ],
    doNotDo: [
      "Do not split purely by line count into pieces that must be read together.",
      "Do not change behaviour while extracting.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when the size comes from a single flat list — a form with many fields, a large static layout — where splitting would obscure the structure.",
    expectedResult:
      "The finding disappears once each remaining unit has one reason to change.",
    confidence: "medium",
  },

  "C-009": {
    problem: "A `useEffect` appears to have no dependency array.",
    whyItMatters:
      "An effect without a dependency array runs after every render. When it also sets state or starts a request, that is a render loop or a request storm.",
    recommendedFix:
      "Add an explicit dependency array listing what the effect reads, or move the work out of the effect entirely.",
    safeFixOrder: [
      "List the values the effect actually reads.",
      "Add them as the dependency array.",
      "If the effect should run once, pass an empty array and confirm nothing it reads changes.",
    ],
    doNotDo: [
      "Do not add an empty array to silence the rule when the effect reads changing values.",
      "Do not disable the exhaustive-deps lint instead of fixing the dependency.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when the array is present but written across lines in a shape the scanner does not match.",
    expectedResult:
      "The finding disappears once the effect's lifecycle is stated explicitly.",
    confidence: "medium",
  },

  "C-011": {
    problem: "A TypeScript suppression comment silences the type checker.",
    whyItMatters:
      "A suppression turns off checking for the whole next line, including errors nobody has seen yet. Without a stated reason, the next reader cannot tell whether it is still needed.",
    recommendedFix:
      "Fix the underlying type, or narrow the suppression to `@ts-expect-error` with a written reason so it fails once the underlying problem goes away.",
    safeFixOrder: [
      "Remove the suppression and read the real error.",
      "Fix the type if the fix is local.",
      "If it is an upstream typing gap, use `@ts-expect-error` with the reason and a tracking reference.",
    ],
    doNotDo: [
      "Do not cast to `any` to remove the suppression — that hides the same problem.",
      "Do not leave `@ts-ignore` without a reason.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive when the comment appears in a fixture whose purpose is to demonstrate the pattern.",
    expectedResult:
      "The finding disappears once suppressions are justified or removed.",
    confidence: "high",
  },
};


const FAMILY_GUIDANCE: Record<string, PublicRuleGuidance> = {
  A: {
    problem:
      "The project architecture or repository setup is missing a convention that makes the codebase easier to understand, validate, or maintain.",
    whyItMatters:
      "Weak project structure slows onboarding, makes ownership unclear, and increases the risk of inconsistent local and CI behavior.",
    recommendedFix:
      "Repair the project convention named by the rule. Start with the affected file or root configuration, make the smallest structural change, and rerun procli quality.",
    safeFixOrder: [
      "Confirm whether the convention should exist at the project root or package level.",
      "Update only the missing or weak convention.",
      "Run the project validation command and rerun procli quality.",
    ],
    doNotDo: [
      "Do not add placeholder files or fake scripts only to satisfy the scanner.",
      "Do not change unrelated project structure in the same fix.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the convention is intentionally provided through another documented project mechanism.",
    expectedResult:
      "The architecture/setup finding should disappear once the expected convention exists and is reachable.",
    confidence: "medium",
  },

  B: {
    problem:
      "The UI/component rule found markup or component structure that may reduce accessibility, clarity, or user experience.",
    whyItMatters:
      "Weak UI structure can block users, hide state, create inconsistent behavior, or make components harder to maintain.",
    recommendedFix:
      "Repair the component behavior named by the rule using semantic markup, explicit states, accessible labels, and focused component boundaries.",
    safeFixOrder: [
      "Open the first affected component.",
      "Fix the user-visible behavior or accessibility contract first.",
      "Run the relevant component or UI tests, then rerun procli quality.",
    ],
    doNotDo: [
      "Do not hide the warning with non-semantic wrappers.",
      "Do not add ARIA attributes when semantic HTML would solve the issue better.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the component is generated, decorative, or already covered by an equivalent accessible pattern.",
    expectedResult:
      "The UI finding should disappear after the component exposes a clearer, accessible, and testable behavior.",
    confidence: "medium",
  },

  D: {
    problem:
      "The data/API rule found an unclear boundary, weak contract, or risky data-handling pattern.",
    whyItMatters:
      "Weak API and data contracts can hide invalid responses, runtime failures, missing validation, or unsafe assumptions.",
    recommendedFix:
      "Make the boundary explicit: define the response shape, validate untrusted data, handle failure paths, and return a predictable result contract.",
    safeFixOrder: [
      "Identify the input/output boundary named by the finding.",
      "Add or tighten the type, validation, and error path.",
      "Run API/data tests and rerun procli quality.",
    ],
    doNotDo: [
      "Do not silence the finding with broad any or unknown casts.",
      "Do not change API behavior without updating callers and tests.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the boundary is intentionally typed and validated elsewhere.",
    expectedResult:
      "The data/API finding should disappear after the boundary has an explicit, validated contract.",
    confidence: "medium",
  },

  E: {
    problem:
      "The TypeScript rule found a weak type contract or compiler-safety gap.",
    whyItMatters:
      "Weak typing allows invalid data, unsafe refactors, and runtime assumptions to pass without compiler feedback.",
    recommendedFix:
      "Replace the weak type pattern with a precise type, safe narrowing, stricter compiler setting, or explicit public contract.",
    safeFixOrder: [
      "Start at the public boundary or exported function named by the finding.",
      "Add the narrowest useful type without changing runtime behavior.",
      "Run typecheck and rerun procli quality.",
    ],
    doNotDo: [
      "Do not replace one weak type with another broad cast.",
      "Do not use ts-ignore or double casts to bypass the issue.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the type weakness is isolated at a third-party boundary and safely wrapped.",
    expectedResult:
      "The TypeScript finding should disappear after the unsafe or implicit type contract is replaced.",
    confidence: "medium",
  },

  G: {
    problem:
      "The project governance/configuration rule found missing or weak metadata, configuration, or repository hygiene.",
    whyItMatters:
      "Weak project metadata and configuration make tooling, CI, ownership, and diagnostics less reliable.",
    recommendedFix:
      "Add or correct the missing project metadata/configuration named by the rule, then verify the project still builds and scans cleanly.",
    safeFixOrder: [
      "Inspect the exact config file named by the finding.",
      "Apply the smallest metadata or configuration correction.",
      "Run the relevant validation command and rerun procli quality.",
    ],
    doNotDo: [
      "Do not add misleading metadata.",
      "Do not change publishing or workspace identity without checking downstream impact.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the metadata is intentionally supplied by a parent workspace or generated system.",
    expectedResult:
      "The governance/configuration finding should disappear after the expected metadata or setting is present.",
    confidence: "medium",
  },

  M: {
    problem:
      "The maintainability rule found code that is harder to review, split, reuse, or safely change.",
    whyItMatters:
      "Maintainability issues increase review effort, regression risk, and the cost of future changes.",
    recommendedFix:
      "Refactor the affected code in small behavior-preserving steps. Prefer extracting pure helpers, reducing responsibility mixing, and simplifying imports or dependencies.",
    safeFixOrder: [
      "Start with the smallest affected file or function.",
      "Extract pure helpers or obvious responsibilities first.",
      "Run targeted tests after each small refactor and rerun procli quality.",
    ],
    doNotDo: [
      "Do not rewrite behavior while doing maintainability cleanup.",
      "Do not split multiple unrelated responsibilities in one commit.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the file is generated, vendored, or intentionally centralized by project policy.",
    expectedResult:
      "The maintainability finding should disappear or downgrade after the code has clearer responsibility boundaries.",
    confidence: "medium",
  },

  P: {
    problem:
      "The performance rule found a pattern that may create avoidable client work, slow rendering, inefficient data loading, or unnecessary runtime cost.",
    whyItMatters:
      "Performance issues can make pages slower, increase server/client load, and degrade user experience.",
    recommendedFix:
      "Move expensive work to the right boundary, reduce repeated work, cache or memoize only when appropriate, and verify behavior with tests or measurement.",
    safeFixOrder: [
      "Confirm the expensive path or runtime boundary named by the finding.",
      "Apply the smallest performance-safe change.",
      "Measure or test the affected behavior before expanding the fix.",
    ],
    doNotDo: [
      "Do not add memoization blindly.",
      "Do not move logic across client/server boundaries without checking behavior.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the work is intentionally small, measured, or outside the hot path.",
    expectedResult:
      "The performance finding should disappear after the expensive or misplaced work is corrected.",
    confidence: "medium",
  },

  R: {
    problem:
      "The state/runtime rule found state, side-effect, or runtime behavior that may be fragile or hard to reason about.",
    whyItMatters:
      "Weak runtime/state patterns can cause stale data, inconsistent UI, hidden coupling, or unpredictable behavior.",
    recommendedFix:
      "Make the state ownership and side-effect boundary explicit. Keep state close to its owner, isolate effects, and add tests for the user-visible behavior.",
    safeFixOrder: [
      "Identify the state or runtime boundary named by the finding.",
      "Simplify ownership before changing behavior.",
      "Run the closest behavior test and rerun procli quality.",
    ],
    doNotDo: [
      "Do not introduce global state to hide local complexity.",
      "Do not move side effects without proving the lifecycle still works.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the state pattern is intentionally isolated and covered by tests.",
    expectedResult:
      "The runtime/state finding should disappear after ownership and side-effect boundaries are clearer.",
    confidence: "medium",
  },

  S: {
    problem:
      "The structure rule found a file, folder, or module organization issue that may make the project harder to navigate or maintain.",
    whyItMatters:
      "Poor structure increases onboarding time, hides ownership, and makes future changes riskier.",
    recommendedFix:
      "Repair the structure issue named by the rule with the smallest move, rename, or boundary cleanup that improves discoverability.",
    safeFixOrder: [
      "Confirm the intended source-of-truth location.",
      "Move or rename only the affected structure.",
      "Update imports and run tests before continuing.",
    ],
    doNotDo: [
      "Do not reorganize broad folders in one commit.",
      "Do not leave compatibility paths undocumented.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the structure is generated or intentionally required by framework conventions.",
    expectedResult:
      "The structure finding should disappear after the project layout matches the expected convention.",
    confidence: "medium",
  },

  T: {
    problem:
      "The testing rule found missing, weak, skipped, or unreliable test coverage.",
    whyItMatters:
      "Weak tests create false confidence and allow regressions to reach users or production.",
    recommendedFix:
      "Add or repair the smallest meaningful test that covers the exported behavior, error path, or user-visible outcome named by the finding.",
    safeFixOrder: [
      "Start with the first affected source or test file.",
      "Write a real assertion for behavior, not implementation details.",
      "Run the test command and rerun procli quality.",
    ],
    doNotDo: [
      "Do not add placeholder tests or empty smoke tests.",
      "Do not skip tests to make the suite pass.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the file is generated, intentionally excluded, or tested through a documented higher-level suite.",
    expectedResult:
      "The testing finding should disappear after meaningful matching coverage exists.",
    confidence: "medium",
  },

  U: {
    problem:
      "The usability/UI quality rule found missing user feedback, unclear interaction state, or incomplete user-facing behavior.",
    whyItMatters:
      "Users need clear loading, empty, error, disabled, and success states to understand what the product is doing.",
    recommendedFix:
      "Add the missing user-facing state or interaction feedback named by the rule, keeping the component behavior explicit and testable.",
    safeFixOrder: [
      "Identify the missing user state from the finding.",
      "Add the smallest visible state or feedback path.",
      "Test the state and rerun procli quality.",
    ],
    doNotDo: [
      "Do not hide missing states with generic fallback UI.",
      "Do not add visual-only feedback without accessible text when needed.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the state is impossible by design or handled by a parent component.",
    expectedResult:
      "The usability finding should disappear after the relevant user-facing state is explicit.",
    confidence: "medium",
  },

  X: {
    problem:
      "The cross-file rule found a relationship, dependency, boundary, or ownership issue across multiple files.",
    whyItMatters:
      "Cross-file issues are risky because they often hide coupling, dead code, circular dependencies, or broken architectural boundaries.",
    recommendedFix:
      "Use the related files as the repair boundary. Confirm the dependency direction, owner, and intended entry point before changing code.",
    safeFixOrder: [
      "Open the related files together.",
      "Fix the smallest dependency or ownership issue first.",
      "Rerun procli quality and the closest tests before broad cleanup.",
    ],
    doNotDo: [
      "Do not delete code before confirming it is truly unreachable.",
      "Do not break public imports while fixing internal boundaries.",
    ],
    falsePositiveGuidance:
      "Treat this as a false positive only when the cross-file relationship is generated, framework-owned, or intentionally exempt.",
    expectedResult:
      "The cross-file finding should disappear after the dependency or ownership boundary is corrected.",
    confidence: "medium",
  },
};

export function getPublicRuleGuidance(
  input: PublicRuleGuidanceInput,
): PublicRuleGuidance {
  const ruleId = normalizeRuleId(input.ruleId) || extractRuleId(input.title);
  const titleGuidance = inferGuidanceFromTitle(input.title);

  if (ruleId && RULE_GUIDANCE[ruleId]) {
    return RULE_GUIDANCE[ruleId];
  }

  if (titleGuidance) {
    return titleGuidance;
  }

  const family = ruleId.split("-")[0];

  return FAMILY_GUIDANCE[family] ?? DEFAULT_GUIDANCE;
}

export function extractRuleId(value: unknown): string {
  const text = String(value ?? "");
  const match = text.match(/\b([A-Z]-\d{3})\b/);
  return match ? match[1] : "";
}

function normalizeRuleId(value: unknown): string {
  return String(value ?? "").trim().toUpperCase();
}

function inferGuidanceFromTitle(value: unknown): PublicRuleGuidance | undefined {
  const title = String(value ?? "").toLowerCase();

  if (
    title.includes("source file is too large") ||
    title.includes("source file is approaching risky size")
  ) {
    return {
      problem:
        "One or more source files are large enough to make safe review, testing, and future change harder.",
      whyItMatters:
        "Large files usually combine multiple responsibilities, which makes changes harder to review, test, and safely refactor.",
      recommendedFix:
        "Split the file by responsibility, starting with pure helpers, constants, type definitions, parsing logic, rendering logic, or orchestration code.",
      safeFixOrder: [
        "Extract code that has no side effects first, such as constants, types, and pure helper functions.",
        "Run the closest targeted tests after each extraction.",
        "Only split behavior-heavy logic after the low-risk extractions are stable.",
      ],
      doNotDo: [
        "Do not rewrite behavior while splitting the file.",
        "Do not move several unrelated responsibilities in one commit.",
      ],
      falsePositiveGuidance:
        "Treat this as a false positive only when the file is generated, vendored, or intentionally a stable schema/config artifact that should remain centralized.",
      expectedResult:
        "The finding should disappear or downgrade after the file drops below the configured size threshold and has clearer responsibility boundaries.",
      confidence: "high",
    };
  }

  return undefined;
}

export function hasExplicitPublicRuleGuidance(ruleId: unknown): boolean {
  const normalizedRuleId = normalizeRuleId(ruleId);

  return Boolean(normalizedRuleId && RULE_GUIDANCE[normalizedRuleId]);
}

