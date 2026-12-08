/**
 * The Experience Model, as one role may see it.
 *
 * The domain builds the model; this decides who is reading it. The rules are
 * the canonical visibility rules rather than a second implementation of them,
 * because a redaction rule applied twice is a rule that will eventually be
 * applied differently, and the version that is wrong here leaks repository
 * paths into a journey step.
 *
 * Redaction removes provenance, never structure. A reader who may not see
 * where a claim comes from still sees the screen, the state and the step —
 * stripping those would show them an application with no journeys, which is a
 * lie about the system caused by a rule about permissions.
 */
import type { ExperienceModelDto, StaticPageModel } from '@procli/contracts';
import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import type { ExperienceModelOptions } from '@procli/domain/application-knowledge';
import {
  projectRelationships,
  projectSubjects,
  seesSource,
  type RoleProjection,
  type SystemModelBundle,
} from '@procli/domain/system-model';

import { narrowEvidenceRef } from './page-model-projection';

export interface ExperienceProjectionOptions extends ExperienceModelOptions {
  readonly role: RoleProjection;
}

export function buildBuilderOnlyExperienceModel(
  bundle: SystemModelBundle,
  options: ExperienceProjectionOptions,
): ExperienceModelDto {
  // The same two projections every Builder Only read starts from: a subject
  // this reader may not see is withheld, and a relationship with a withheld
  // end goes with it. The experience model is built from what remains, so it
  // cannot reach around the visibility rules to name something.
  const subjects = projectSubjects(bundle.subjects, options.role);
  const visibleIds = new Set(subjects.map((subject) => subject.id));

  const model = buildBuilderOnlyExperience(
    {
      ...bundle,
      subjects,
      relationships: projectRelationships(bundle.relationships, visibleIds, options.role),
    },
    { pages: options.pages, limits: options.limits },
  );

  const role = options.role;

  return {
    ...model,
    screens: model.screens.map((screen) => ({
      ...screen,
      evidence: screen.evidence.map((item) => narrowEvidenceRef(item, role)),
    })),
    states: model.states.map((state) => ({
      ...state,
      // The branch expression is source text, and a reader who may not see
      // source does not read it. The plain-language summary survives, so the
      // state still says what it is for rather than disappearing.
      condition: seesSource(role) ? state.condition : undefined,
      evidence: state.evidence.map((item) => narrowEvidenceRef(item, role)),
    })),
    interactions: model.interactions.map((interaction) => ({
      ...interaction,
      // The literal an unresolved destination was reaching for is source text.
      // The interaction still reports itself unresolved through its target
      // kind, so the gap is never hidden — only the string.
      unresolvedTarget: seesSource(role) ? interaction.unresolvedTarget : undefined,
      condition: seesSource(role) ? interaction.condition : undefined,
      evidence: interaction.evidence.map((item) => narrowEvidenceRef(item, role)),
    })),
    transitions: model.transitions.map((transition) => ({
      ...transition,
      condition: seesSource(role) ? transition.condition : undefined,
      unresolvedTarget: seesSource(role) ? transition.unresolvedTarget : undefined,
      evidence: transition.evidence.map((item) => narrowEvidenceRef(item, role)),
    })),
  };
}

/** Reconstructed pages keyed the way the model expects them. */
export function pagesByRoute(
  models: readonly { readonly routeSubjectId: string; readonly model: StaticPageModel }[],
): Map<string, StaticPageModel> {
  return new Map(models.map((entry) => [entry.routeSubjectId, entry.model]));
}
