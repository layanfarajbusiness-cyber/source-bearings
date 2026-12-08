/**
 * What the gap analysis must find in the fixture application, and what it must
 * not.
 *
 * The `absent` list is the more important half, and it is the half that would
 * be missing from a corpus written by somebody measuring how clever the
 * analyzers are. Every entry on it is something that looks like a problem and
 * is not: a link whose destination is computed, a confirmation page with no way
 * out, a webhook nobody calls, two schemas that share field names and state
 * different rules, one component rendered twice, a generated file full of
 * repetition. An analyzer that reports any of them is worse than one that
 * reports nothing, because each one sends somebody to change working code.
 *
 * Every entry is written as `CATEGORY/SUBCATEGORY ~ words a reader sees`, so
 * an owner can check it against the fixture without reading an id.
 */
import type { GapCorpusExpectation } from '../../../packages/analysis/src/builder-only/accuracy/gaps-accuracy';

export const GAP_EXPECTATIONS: GapCorpusExpectation = {
  /**
   * The dimensions whose lists below are complete.
   *
   * Four of the six. `INFORMATIONAL` is left out because backend observations
   * legitimately grow as the fixture grows and pinning them would make every
   * addition to the corpus a test failure; `PROBABLE_CONCERNS` is left out
   * because missing-state detection is the weakest analyzer and its output is
   * asserted through its `absent` list instead.
   */
  exhaustive: ['CONFIRMED_DEFECTS', 'RECONCILIATION', 'DUPLICATION', 'REACHABILITY'],

  present: [
    /* Case 1: a link to a route that does not exist. */
    'BROKEN_REFERENCE/LINK_TO_MISSING_ROUTE ~ /chekout/review',
    /* Case 1 again, from the experience side: the same cause, a second view. */
    'BROKEN_EXPERIENCE/ACTION_WITH_BROKEN_TARGET ~ Review your order',
    /* Case 4: the journey that stops at the step which is not there. */
    'BROKEN_EXPERIENCE/JOURNEY_ENDS_AT_BROKEN_TRANSITION ~ Checkout',

    /* Case 3: a real page nothing links to, under coverage that cannot prove it. */
    'REACHABILITY/NO_INBOUND_PATH_ESTABLISHED ~ Audit log',

    /* Case 6: a field the front end sends that the back end does not declare. */
    'FRONTEND_EXPECTATION/FIELD_NOT_ACCEPTED_BY_BACKEND ~ giftNote',

    /* Case 18: the form takes eighty characters and the server takes forty, so
     * a person can fill the field in and be refused by a server they cannot
     * see. Only this direction — a form stricter than its server rejects
     * early, which somebody may have meant. */
    'CONTRACT_MISMATCH/VALIDATION_CONSTRAINT_MISMATCH ~ note',
    /* Case 19: the select offers a third delivery slot the schema's stated
     * list does not hold. */
    'CONTRACT_MISMATCH/ENUM_VALUE_MISMATCH ~ deliverySlot',

    /* Case 11: two handlers built from two copies of one schema. Two findings
     * under one cause — the bodies are identical and so are the field
     * mappings, which is two pieces of evidence about one duplicated handler
     * rather than two unrelated problems. */
    'DUPLICATION/EXACT_DUPLICATE ~ POST /api/admin/orders and POST /api/orders are the same handler',
    'DUPLICATION/EXACT_DUPLICATE ~ The field mapping in POST /api/orders',
  ],

  absent: [
    /* Case 18 again, the other way round: `amount` carries `min="1"` against a
     * schema stating `positive`, and `email` carries `type="email" required`
     * against `.email().min(1)`. Two rule languages saying the same thing. */
    'CONTRACT_MISMATCH/VALIDATION_CONSTRAINT_MISMATCH ~ amount',
    'CONTRACT_MISMATCH/VALIDATION_CONSTRAINT_MISMATCH ~ email',
    'CONTRACT_MISMATCH/ENUM_VALUE_MISMATCH ~ email',

    /* Case 2: a destination computed at run time is unknown, never broken. */
    'BROKEN_REFERENCE/LINK_TO_MISSING_ROUTE ~ Continue where you left off',
    'BROKEN_EXPERIENCE/ACTION_WITH_BROKEN_TARGET ~ Continue where you left off',

    /* Case 3: an unprovable verdict must never be stated as a proof. */
    'REACHABILITY/PROVEN_UNREACHABLE_ROUTE ~ Audit log',

    /* Case 5: a confirmation page with nothing to do next is not broken. */
    'BROKEN_EXPERIENCE/STATE_WITHOUT_EXIT ~ Confirmation',
    'BROKEN_EXPERIENCE/NAVIGATION_CYCLE_BLOCKS_DESTINATION ~ Confirmation',
    'BROKEN_EXPERIENCE/NAVIGATION_CYCLE_BLOCKS_DESTINATION ~ Home',

    /* Case 9: a webhook with no frontend caller is a working webhook. It may
     * appear as an informational observation; it must never be a defect. */
    'BROKEN_REFERENCE/ ~ Create payment',
    'FRONTEND_EXPECTATION/ ~ Create payment',

    /* Case 12: two schemas sharing field names and stating different rules. */
    'DUPLICATION/EXACT_DUPLICATE ~ POST /api/refunds',
    'DUPLICATION/STRONG_DUPLICATE_CANDIDATE ~ POST /api/refunds',

    /* Case 13: one component rendered twice is reuse, and reuse is not filed. */
    'DUPLICATION/EXACT_DUPLICATE ~ Price tag',
    'DUPLICATION/STRONG_DUPLICATE_CANDIDATE ~ Price tag',
    'DUPLICATION/SIMILAR_PATTERN ~ Price tag',

    /* Case 15: generated output repeats on purpose. */
    'DUPLICATION/ ~ routes.generated',
    'DUPLICATION/ ~ ROUTES_COPY',

    /* An HTML `type="email"` control and a `string` field are not a conflict. */
    'CONTRACT_MISMATCH/FIELD_TYPE_MISMATCH ~ email',

    /* A field whose requiredness nothing established is never a confirmed
     * absence. `amount` is required by the schema and the extractor does not
     * record that, so the honest answer is silence rather than a defect. */
    'FRONTEND_EXPECTATION/REQUIRED_BACKEND_FIELD_ABSENT ~ amount',
  ],
};

/**
 * What stands between the current numbers and 1.00 everywhere.
 *
 * Recorded rather than hidden, and each entry names the extractor limit behind
 * it rather than the analyzer. An entry here is a reason a threshold is where
 * it is; it is not permission for it to drop.
 */
export const KNOWN_GAPS: readonly string[] = [
  'Requiredness is only recorded for fields a schema marks optional, so a required field the front end never sends cannot be reported as a confirmed defect.',
  'A form whose submit handler is defined in the same file is not traced as a flow, so its request fields are read from the reconstructed page rather than from lineage.',
  'Route-handler duplication is detected through the operation sequence and the field mapping rather than through the schema declaration, because schema subjects are not extracted at model version 1.0.0.',
];
