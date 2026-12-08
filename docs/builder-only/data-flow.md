# Data Flow

Where a value begins, what happens to it, and where it ends up — followed from
a control on a screen through checking, shaping, the code that receives it, the
store or system it reaches, and back to what a person sees.

This is static analysis. Nothing here executes repository code, calls a
customer's API, connects to a customer's database, or claims runtime
behaviour. Every sentence the interface shows is composed from something read
out of source, or says that it could not be.

## What it answers

A reader who does not code can select a form, a server function, an endpoint or
a page and get an answer to each of these:

| Question | Where the answer comes from |
|---|---|
| Where does the data begin? | The reconstructed page's controls, or the request the handler reads. |
| What information enters? | `DataFlowInputDto`, with the visible label, the submitted name and the rules the source states. |
| Which field is being followed? | `DataFlowValueDto`, minted once and referenced by id everywhere after. |
| What validates it? | `VALIDATION` steps: a schema the walk opened, or a guard clause it read. |
| What accepts or rejects it? | The two arms of the guard, as `BRANCH_TRUE` and `BRANCH_FALSE` edges. |
| How is it transformed? | The specific operation — trim, lower-case, parse, rename — never a vague "transforms". |
| Which function receives it? | `SERVICE_CALL`, `SERVER_ACTION`, `FUNCTION_CALL`, with the canonical subject where one exists. |
| Is it sent to another provider? | `EXTERNAL_API_CALL`, with the host, and an `EXTERNAL_SIDE_EFFECT` end point. |
| Is it read, written, updated, deleted? | Five distinct operations, plus three for caches. |
| Where is it stored? | The canonical `DATA_ENTITY` subject where one matches; the entity name and a limitation where none does. |
| Does work continue asynchronously? | `QUEUE_PUBLISH` and `EVENT_EMIT`, drawn in their own lane, with the continuation explicitly not claimed. |
| What result comes back? | `RETURNED_RESPONSE`, `REDIRECT_RESULT`, `ERROR_OUTPUT`. |
| Where is the result displayed? | The route the redirect reaches, linked back to the reconstructed page. |
| Where does the evidence stop? | `flow.unresolved`, and the step's own `UNKNOWN` derivation. |
| Which lines prove it? | `evidence` on every step, mapping, value and input, with a bounded redacted excerpt. |

## Where the code is

| Layer | Path | What it owns |
|---|---|---|
| Contract | `packages/contracts/src/builder-only/data-flow.types.ts` | The one shape everything reads. Version 1.0.0. |
| Extraction | `packages/analysis/src/builder-only/data-flow/` | The walk, the adapter matrix, the layout and the wording. |
| Domain | `packages/domain/src/application-knowledge/data-flow/` | The store port, coverage, and what a count may claim. |
| Projection | `packages/projections/src/builder-only/data-flow-projection.ts` | What each role may see. |
| Application | `packages/application/src/builder-only/` | Three read routes, with request validation. |
| Persistence | `packages/persistence/src/builder-only/data-flow-store.ts` | In-memory and Postgres, behind one port. |
| Interface | `apps/web/src/features/builder-only/data-flow/` | Five surfaces over one traced model. |
| Accuracy | `packages/analysis/src/builder-only/accuracy/data-flow-accuracy.ts` | Precision and recall, per dimension. |

## The rules the implementation enforces

Each of these is a rule the opposite of which reads as a fact about the
application rather than about the analysis. Each has a test.

**An import is not a call.** A step exists because the source invokes
something. `packages/analysis/.../trace-function.ts` never promotes an import,
and the fixture application imports a service function it does not call
specifically so the corpus can assert its absence.

**A call is not a field transfer.** A step and a *field mapping* are separate
shapes. A call whose arguments could not be read produces a step with no
mappings and a stated reason, rather than a mapping nothing supports.

**An unknown transformation is not the identity function.** Where a helper
could not be opened, its output is a fresh `UNKNOWN` value — never the input
passed through — and the lineage graph does not traverse it. A reader following
`email` into an opaque helper is told the trail stops.

**A name is not evidence.** `db.user.create` is a database write because `db`
resolves, through the import graph, to a module that constructs a supported
client, and because `create` is a listed verb. A variable called `db` that
resolves to nothing produces an unresolved call.

**Two values that share a name are two values.** Fields are tracked per object
rather than merged, so a delivery note that travelled inside the same object as
an amount does not claim to have reached the amount column. Every discriminator
carries the call site, so two `Schema.parse(...)` calls in one function produce
two sets of checked fields; and where the object a field is read from is itself
ambiguous, each candidate keeps its own field rather than sharing one.

**A name is not a request, and a receiver is not a framework binding.**
`request.json()` is a request body read when `request` is the parameter the
framework hands the handler. On a local variable of the same name it is
recorded as inferred, with a limitation code, rather than as proven.

**A branch is described by its shape.** The plain-language summary of a
condition is composed from syntax alone. Reading `ok`, `success`, `admin` or
`allowed` out of an identifier inverted on ordinary code — `response.ok ===
false` summarised as "the previous step succeeded" — and for the reader who
cannot see the expression that sentence is unverifiable.

**A check does not claim which arm stops.** An `if` with no `else` whose body
leaves is the same shape for a guard that rejects a bad value and a shortcut
that returns a good one early, so the explanation says one path ends here
without asserting which.

**Unavailable is not zero.** Every count carries its own state, and a domain
that was not traced reports `null`. A `0` a reader believes is worse than no
number.

## The supported profile

Read from `packages/analysis/src/builder-only/data-flow/adapters.ts`, which is
also what the Data Flow page publishes — the documentation and the behaviour
cannot drift apart because they are the same list.

| Kind | Supported |
|---|---|
| Forms | HTML controls on reconstructed pages, React Hook Form `register` |
| Checking values | Zod, Yup, Valibot, HTML attributes, guard clauses |
| Databases | Prisma, Drizzle, Mongoose, Knex, Supabase |
| Caches | Redis (ioredis, node-redis, Upstash), Next.js data cache |
| Queues and events | BullMQ |
| Calls out | `fetch` |

A library not on that list is not wrong and not absent — it is opaque. The walk
records an external boundary naming the specifier, which is a statement about
the analysis rather than a claim about the repository.

## What is bounded, and what says so

| Bound | Value | What happens at the limit |
|---|---|---|
| Call depth | 6 | `depthTruncated`, a limitation code, and the flow is never `COMPLETE`. |
| Steps per flow | 240 | `stepsTruncated`, with a limitation code. |
| Values per flow | 600 | Lineage falls back to object level, and says so. |
| Branches per function | 16 | A limitation code. |
| Extraction wall clock | 120s | Entry points are deferred **by name**, with a resume token. |
| Catalogue page | 25, max 100 | The window reports the total it came from. |
| Excerpts per flow | 300, 4000 chars, 60 lines | Both bounds are the store's contract, enforced in the schema. |

A loop body is walked once, and the flow says so. A cycle stops at the second
visit, and the flow says so. Neither is silent, because a bounded answer that
looks complete is the one thing a bounded answer must never be.

## Roles

| | Builder / Reviewer | Everyone else |
|---|---|---|
| Steps, lanes, end points | Yes | Yes — redaction removes provenance, never structure |
| Step label | Names the field, entity or function | The operation's own words (`plainLabel`) |
| Field mapping summary | Names both fields | The mapping's shape (`plainSummary`) |
| Value name | The identifier | The product's label |
| Branch expression | Yes | The plain-language summary only |
| Paths, ranges, excerpts | Yes | No |
| Column names | Yes | No — the entity and the operation survive |
| Configuration value name | Yes | "a configuration value" |
| Configuration value contents | Never read | Never read |
| Group (collapsed section) label | The function or route | The lane and position (`plainLabel`) |
| End point label | Names the host, route or entity | The kind's own words (`plainLabel`) |
| Unresolved reason | Names the specifier | `plainReason`, which names nothing |
| A control's literal `defaultValue` | Yes | No |
| Value type name, constraint bound and message | Yes | No |
| `externalTarget` (the host or package) | Yes | No |
| `routePattern` | Yes | No, in the row and the detail alike |

Reads are served with `revalidate: 0`. These payloads are projected for the
reader, so two readers must never share a cache entry for one URL.

Nothing in the projection edits prose to remove identifiers. The analysis
composes both wordings and the projection swaps one for the other, because
rewriting a sentence to make it safe is a rule nobody can verify.

## Accuracy

`npm run builder-only:accuracy-gate` reports precision and recall per
dimension and gates both. Recall is gated because a walk that
establishes nothing has perfect precision: it asserts no false step because it
asserts no step. Two counts are gated at zero — steps invented, and steps
silently dropped.

The corpus is one realistic application rather than a set of snippets, because
the interactions are where a plausible implementation is wrong: a form's
control names have to meet a `formData.get` in another file, a schema declared
in a third has to be opened, and a Prisma client reached through a `lib/db`
re-export has to resolve.

`KNOWN_GAPS` in `tests/builder-only/accuracy/data-flow-corpus.ts` records what
the corpus does not yet measure, so the distance to complete coverage is a list
somebody can work through rather than a number nobody can explain.

Precision means different things per dimension, and the difference is worth
reading before the number is. STORES, OUTPUTS, CALLS and UNRESOLVED are scored
**exhaustively**: the corpus names everything those dimensions should contain,
so anything else the walk asserts counts against precision. INPUTS,
VALIDATIONS, TRANSFORMATIONS and LINEAGE are scored against their `absent`
lists, so their precision reports "none of the predicted mistakes" rather than
"nothing unsupported was asserted". Turning exhaustive scoring on is what found
the corpus itself to be incomplete, which is the argument for it.

A corpus gate cannot see a flow that disappears, a database read recorded as a
list filter, or a value merged with another of the same name — none of those
appear on a forbidden list. `tests/builder-only/data-flow/accuracy-rules.test.ts`
holds one minimal repository per rule for exactly that reason.
