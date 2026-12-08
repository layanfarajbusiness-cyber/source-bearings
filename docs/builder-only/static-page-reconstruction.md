# Static page reconstruction: what is supported, and what is not

Procli reads a repository at an authorised commit and reconstructs what each
route draws. It never runs the application, never imports a repository
component, never evaluates repository JavaScript or CSS, and never fetches
anything from the reconstructed page. Everything below follows from that.

The supported profile for this phase is **Next.js App Router, React,
TypeScript**. Other frameworks are recognised as unsupported rather than
misread; adding one is an adapter, not a change to the page model.

The two tables are the contract. A construct in the first is expected to
reconstruct and is covered by the accuracy gate. A construct in the second is
expected to stay **visible and labelled** — a bounded component, an unresolved
region, or a named limitation code — and never to disappear silently or be
guessed at.

---

## Supported

### Route composition

| Construct | Reconstructed as | Notes |
| --- | --- | --- |
| `app/**/page.tsx` | The innermost layer of one nested tree | The file is taken from the route subject's own evidence, never guessed from the URL |
| `layout.tsx` chain | Nested: each layout's `children` receives the next layer | Outermost first, from the `app` directory down. `children` is followed through providers, shell components and `props.children` |
| Route groups `(name)` | Part of the chain, absent from the URL | The reason the page file cannot be guessed from the path |
| `template.tsx` | A layer inside the layout of the same folder | Layout, then template, per directory |
| `loading.tsx` | A `Loading` state, beside the page in the innermost slot | Nearest file wins, as the framework resolves it |
| `error.tsx` | A `Request error` state, beside the page | |
| `not-found.tsx` | A `Not found` state, beside the page | |
| A layout that never renders `children` | The rest of the route appended inside it | Limitation `ROUTE_SLOT_NOT_RENDERED` |
| A layout that renders `children` twice | The route drawn at the first | Limitation `ROUTE_SLOT_RENDERED_MORE_THAN_ONCE` |

Extractor `2.0.0` produces the nested tree. Pages stored by `1.x` drew the
chain as sibling roots; they are served with `legacyExtractor: true` and the
interface says the preview came from an earlier renderer until a new scan
rebuilds them.

### Reconstruction outcomes

Every eligible route (the render-capability policy in
`packages/domain/src/application-knowledge/page/render-capability.ts`) gets a
persisted outcome in `procli_builder_only_page_reconstructions`, whether or not
a page was built: `RECONSTRUCTED`, `PARTIAL` or `UNAVAILABLE`, plus a reason
code. `GET …/builder-only/page-reconstruction/:routeSubjectId` returns it with
status 200 for any route in the analysed model; 404 means the route itself is
not there.

### Module and component resolution

| Construct | Notes |
| --- | --- |
| Relative imports | Including `index` files and extensionless specifiers |
| `tsconfig`/`jsconfig` `paths` aliases | Read from the repository's own config, `extends` followed, longest prefix first |
| `baseUrl` | Honoured when resolving `paths` targets |
| Default exports | Function declarations and `export default` assignments |
| Named exports | Including aliased imports (`import { A as B }`) |
| Re-export barrels | Followed through `export { X } from './x'`, cycle-safe |
| Function components | `function`, arrow, and function-expression forms |
| Local components | Declared in the same file as the page |
| Wrapper components | Expanded inline, with the call site's props bound |
| `children` | The call site's JSX, walked in the file that wrote it |
| Named component props | Bound at the call site; literals substitute, others become placeholders |
| Static JSX props | Strings, numbers, booleans, bare attributes |
| JSX passed as a prop | Drawn where it is received |
| Component composition | To a depth of 12, then bounded and labelled |
| Recursion | Detected and stopped, with a labelled box saying so |
| Client and server components | Both read as source; the boundary does not change the reconstruction |
| Shared components | Resolved once per snapshot and reused across routes |

### Visible content

| Construct | Notes |
| --- | --- |
| HTML primitives | Mapped onto the sixteen drawable kinds |
| Literal JSX text | `PROVEN` |
| `{'literal'}` expressions | `PROVEN` |
| Template literals | Folded when every substitution is a literal the snapshot declares — `RESOLVED` |
| String concatenation | Same rule |
| `const` bindings | Folded when the file never reassigns the name |
| Static arrays and objects | Folded, including member and index access |
| `.map()` over a declared array | One drawn item per entry, bounded at 24, truncation reported |
| `.map()` over anything else | Exactly one row, labelled with the expression that repeats it |
| Fragments | Transparent |
| `cond && <X/>` | A branch with a state |
| `cond ? <X/> : <Y/>` | Two mutually exclusive states |
| Early `return` | A state, guarded by the enclosing `if` arm |
| `if`/`else` returns | Two states; the else arm is the negation of its own condition |
| `switch` returns | One state per `case`, plus the `default` clause |
| Accessible names, `alt`, `placeholder`, labels | Carried as text or properties |

### Styling

| Construct | Notes |
| --- | --- |
| Static `className` strings | Matched against global stylesheets, else kept as an unexpanded utility class |
| CSS Modules | Followed through the default import to the module file |
| Global CSS | Matched by class name; `INFERRED`, because nothing proves the sheet is loaded on this route |
| Static inline styles | `PROVEN` |
| `@media (min-width: …)` / `(max-width: …)` | A viewport variant, `RESOLVED`, with the real width |
| `@media (prefers-color-scheme: …)` | A theme variant |
| `.dark`, `.light`, `[data-theme="…"]` scopes | A theme variant |
| Utility breakpoint prefixes (`sm:`…`2xl:`) | A viewport variant, `INFERRED`, carrying `RESPONSIVE_BREAKPOINT_ASSUMED` |
| Utility theme prefixes (`dark:`, `light:`) | A theme variant |
| `clsx`, `classnames`, `cn`, `cx`, `twMerge`, `twJoin` | Resolved when every argument is settled by the source; nested calls included |
| `cva(…)` / `tv(…)` variants in the same file | Base classes plus the chosen variant, or its default |
| Custom properties (`var(--x, fallback)`) | Substituted from `:root`, `html`, `body`, `[data-theme]`, `.dark`/`.light` and `@theme` declarations; a themed override becomes a theme-conditioned token. `origin: CSS_VARIABLE`, `authoredValue` kept |
| Tailwind utilities | Expanded when the snapshot uses Tailwind (dependency, config, or CSS directive): spacing, sizing, type, colours with `/opacity`, borders, radius, shadows, flex/grid, position, arbitrary `[…]` values. Each token keeps `utilityClass` and `origin` (`TAILWIND_STANDARD`, `TAILWIND_CONFIG`, `TAILWIND_ARBITRARY`, `TAILWIND_THEME_CSS`) |
| `tailwind.config.*` | *Read, never run*: string literals under `theme` / `theme.extend` (colours, radius, spacing, font sizes). Anything computed makes standard utilities `INFERRED` |

### Components the snapshot does not contain

Package components are read through the component-semantics registry
(`packages/analysis/src/builder-only/component-semantics/`): one adapter per
library, never a library name in the walker.

| Construct | Reconstructed as |
| --- | --- |
| `Fragment`, `StrictMode`, `Context.Provider`, known library providers | Drawn through; X-ray lists the wrapper with `PROVEN_`/`KNOWN_LIBRARY_`/`INFERRED_TRANSPARENT` |
| `Suspense` | Drawn through; `fallback` becomes a `Loading` state |
| A local component whose every branch only renders `children` | Drawn through (auth and feature-flag wrappers) |
| Radix / shadcn parts (`Dialog.Trigger`, `Tabs.List`, `Select.Item`, …) | The control each part is; `asChild` is drawn through |
| Headless UI, MUI, Chakra, Clerk | Controls, forms and regions per adapter |
| `import * as NS` from a package or a local module; `const X = NS.Part`; `{ A, B }` objects of components; `dynamic()`/`lazy()`; `await import()` destructuring | Followed statically to what they name |
| Monorepo workspace packages (`@acme/ui`) | Resolved to their source through the package's own `package.json` |
| `styled.nav`, `motion.div` | The element they wrap |
| An element picked by a local variable or a prop (`as: Heading = 'h2'`, `level ? 'h3' : 'h4'`) | That element, or its kind when every candidate is the same kind |
| Anything else from a package | A bounded box, `PACKAGE_COMPONENT_OPAQUE` |

### Assets

| Construct | Notes |
| --- | --- |
| Local raster and SVG paths | Carried as a path and an `alt`, never inlined |
| `next/image` | Drawn as an image |
| `next/link` | Drawn as a link |
| `next/form` | Drawn as a form |
| Icon libraries (Lucide, Heroicons, react-icons, Radix icons, Tabler, Phosphor, MUI icons) | Drawn as icons |
| Image dimensions | Carried as properties when literal |

---

## Unsupported, and visible

Each row leaves something on the page. None of them is silence.

| Construct | What the reader sees | Limitation code |
| --- | --- | --- |
| A file that will not parse | An unresolved region naming the file | `FILE_DID_NOT_PARSE`, `PAGE_FILE_DID_NOT_PARSE` |
| No default-exported component | An unresolved region | `NO_DEFAULT_EXPORT_COMPONENT` |
| A component from a package with no adapter | A bounded box naming the package | — |
| An import that matches no file | A bounded box | `COMPONENT_NOT_RESOLVED` |
| A member the source does not settle (`Card.Header = …` at runtime) | A bounded box | `COMPONENT_NOT_RESOLVED` |
| JSX nested more than 160 levels, or deeper than the parser can read | An unresolved region | `JSX_NESTING_LIMIT_REACHED`, `FILE_DID_NOT_PARSE` |
| More than 200 classes on one element | The first 200 | `CLASS_LIST_TRUNCATED` |
| A `var()` nothing declares | Not applied; named in X-ray | `CSS_VARIABLE_NOT_RESOLVED` |
| A computed tag name | An unresolved region | `DYNAMIC_ELEMENT_TAG` |
| Recursion | A bounded box at the cut | `COMPONENT_RECURSION_STOPPED` |
| A component chain deeper than 12 | A bounded box at the cut | `COMPONENT_DEPTH_LIMIT_REACHED` |
| More than 12 branches in one component | The first twelve, and a named limitation | `BRANCH_LIMIT_REACHED` |
| A static list longer than 24 entries | The first 24, and a named limitation | `STATIC_REPETITION_TRUNCATED` |
| Dynamic text | A placeholder describing the expression | `DYNAMIC_TEXT_CONTENT` |
| A class list the source does not settle | No styling claimed | `DYNAMIC_CLASS_NOT_RESOLVED` |
| Spread props (`{...rest}`) | A named limitation on the node | `SPREAD_PROPERTIES_NOT_RESOLVED` |
| A property that is not statically resolvable | A named limitation on the node | `PROPERTY_NOT_STATICALLY_RESOLVABLE` |
| `dangerouslySetInnerHTML` | Not carried at all | `PROPERTY_NOT_STATICALLY_RESOLVABLE` |
| An HTML element outside the mapping | A plain region carrying the tag name | `UNMAPPED_HTML_ELEMENT` |
| `<script>`, `<style>`, `<head>` and friends | Not drawn | `NON_VISUAL_ELEMENT_SKIPPED` |
| A link destination that does not resolve to a route | An unresolved destination, never a working link | `NAVIGATION_TARGET_NOT_RESOLVED`, `ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE` |
| No width-conditional styling found | Widths offered as viewing choices only | `RESPONSIVE_VARIANTS_NOT_ESTABLISHED` |
| No theme-conditional styling found | No theme selector | `THEME_VARIANTS_NOT_ESTABLISHED` |
| More excerpts than the store keeps | A named limitation on the model | `PAGE_MODEL_EXCERPTS_TRUNCATED` |
| A route the pass did not reach in time | A pending route, named | `PAGE_MODEL_NOT_EXTRACTED_WITHIN_BUDGET` |
| A page whose extraction threw | A named failure for that route alone | `PAGE_MODEL_EXTRACTION_FAILED` |

## Not attempted in this phase

Not misread — not attempted. Nothing on this list produces a partial answer:

- Running, deploying, or previewing the application
- Crawling the running application, or any network request from a replica
- Running a Tailwind config or plugin (configs are read as literals only)
- Drawing SVG or raster image content (paths and alt text only)
- Resolving an action's destination to a canonical route subject
- Frameworks other than the Next.js App Router
- Pages Router, Remix, SvelteKit, Vue, Angular
- CSS-in-JS whose declarations are computed at runtime
- Styling from `:hover`, `:focus` and other states the replica cannot enter
- Journeys, data-flow tracing, frontend/backend reconciliation, duplication

---

## Page View and X-ray

Page View draws the application: unresolved elements are quiet placeholders,
dynamic text is a marked chip, and the page's status is one line
("Reconstruction: Partial · 4 items unresolved") that expands to the detail.
X-ray draws the same nodes and adds every explanation: bounded components,
unknown reasons, wrappers drawn through, limitation codes. Journeys draw the
same replica in each step card and say "Preview pending" or "Preview
unavailable" from the stored outcome.

## Resumable extraction

A run whose time budget ends before every route queues
`workspace.pages.continue` for the same snapshot. The continuation re-reads
the commit, extracts only routes with no page, appends them
(`appendPageModels`, never a replace), upserts their outcomes, re-derives data
flows and gaps from the full page set, and clears the snapshot's
"incomplete" statement once done. It queues itself again only while it makes
progress, for at most 20 passes.

## Measuring it

`pnpm builder-only:rendering-report` (optionally `PROCLI_RENDER_REPO=/path`)
reads a repository on disk as a scan would and prints the dashboard: outcomes
by status and reason, resolved component and style shares, wrappers drawn
through, unknown share, timing, model size and composition, and the top
unresolved components and styles. `tests/builder-only/accuracy/rendering-corpus.test.ts`
holds the reference application and its floors.

## Safety properties

These hold by construction and are asserted by tests:

- **No execution.** The snapshot is parsed as text in an in-memory file
  system. Nothing imports, calls, bundles or evaluates repository code, and
  the extractor's own source is scanned for `eval`, `new Function`, dynamic
  `import()` and process spawning.
- **No executable content in the model.** `StaticPageModel` has no field that
  can carry a component, a constructor, a handler, raw markup or a source
  fragment. A shape that cannot express executable content cannot be tricked
  into carrying it.
- **No repository CSS in the host document.** The renderer builds a
  `React.CSSProperties` object from an allowlist of properties and refuses
  values carrying `url(`, `var(`, at-rules, comments or declaration
  punctuation. `position` is not on the allowlist: a repository that could
  place an element over Procli's chrome is a phishing surface.
- **Inert controls.** A reconstructed button is a styled span, a link carries
  its destination in words, a field is an inert box. Nothing navigates,
  submits, types, stores or fetches.
- **Bounded.** Component depth, branch count, static repetition, excerpt size
  and excerpt count are all capped, and every cap is reported rather than
  applied silently.
