/**
 * The metadata slice of a quality rule.
 *
 * A `QualityRule` is a detector: it carries a `detect` function, documentation
 * and applicability filters. Consumers that only classify or render findings
 * need none of that — they need to know what kind of thing the rule is. This
 * type is that subset, and `QualityRule` is structurally assignable to it, so
 * the same functions work on a live rule or on a generated descriptor.
 */
import type { FindingImpact, FindingScope } from "../../classification";
import type { RuleCategory, RuleConfidence, RuleMaturity } from "../core/rule.types";

export type RuleDescriptor = {
  readonly id: string;
  readonly name: string;
  readonly category: RuleCategory;
  readonly defaultImpact: FindingImpact | null | undefined;
  readonly defaultScope: FindingScope | null | undefined;
  readonly defaultConfidence: RuleConfidence;
  readonly maturity: RuleMaturity;
  readonly requiresAst: boolean;
  readonly supportsCrossFile: boolean;
};
