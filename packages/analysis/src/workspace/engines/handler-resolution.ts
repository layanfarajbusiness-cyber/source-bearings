import type {
  ConnStatus,
  ResolutionStep,
  ResolutionStepStatus,
} from "../substrate/edge.types";

export type HandlerResolutionKind =
  | "direct-identifier"
  | "object-property"
  | "destructured-alias"
  | "prop"
  | "context"
  | "hook-return"
  | "higher-order"
  | "callback-registration"
  | "event-listener"
  | "configuration-object"
  | "spread-props"
  | "native-form"
  | "server-action"
  | "external"
  | "unknown";

export interface HandlerResolutionInput {
  expression: string;
  localHandlers?: string[];
  objectProperties?: Record<string, string>;
  destructuredAliases?: Record<string, string>;
  propHandlers?: Record<string, string>;
  contextHandlers?: Record<string, string>;
  hookReturnHandlers?: Record<string, string>;
  higherOrderHandlers?: Record<string, string>;
  callbackRegistrations?: Record<string, string>;
  eventListeners?: Record<string, string>;
  configurationHandlers?: Record<string, string>;
  spreadPropCandidates?: string[];
  nativeFormTarget?: string;
  serverActionTarget?: string;
  externalTarget?: string;
}

export interface HandlerResolutionResult {
  status: ConnStatus;
  kind: HandlerResolutionKind;
  target?: string;
  candidateTargets: string[];
  reason: string;
  resolutionPath: ResolutionStep[];
}

function cleanExpression(expression: string): string {
  return expression
    .trim()
    .replace(/^\{/, "")
    .replace(/\}$/, "")
    .replace(/^\(\)\s*=>\s*/, "")
    .trim();
}

function resolved(input: {
  kind: HandlerResolutionKind;
  target: string;
  resolver: string;
  reason: string;
}): HandlerResolutionResult {
  return {
    status: "structurally-verified",
    kind: input.kind,
    target: input.target,
    candidateTargets: [input.target],
    reason: input.reason,
    resolutionPath: [
      {
        resolver: input.resolver,
        status: "resolved",
        targetId: input.target,
        reason: input.reason,
      },
    ],
  };
}

function toResolutionStepStatus(status: ConnStatus): ResolutionStepStatus {
  if (status === "structurally-verified" || status === "runtime-verified") {
    return "resolved";
  }
  return status;
}

function unresolved(input: {
  kind: HandlerResolutionKind;
  status: ConnStatus;
  candidates?: string[];
  resolver: string;
  reason: string;
}): HandlerResolutionResult {
  return {
    status: input.status,
    kind: input.kind,
    candidateTargets: input.candidates ?? [],
    reason: input.reason,
    resolutionPath: [
      {
        resolver: input.resolver,
        status: toResolutionStepStatus(input.status),
        reason: input.reason,
      },
    ],
  };
}

function lookup(
  expression: string,
  table: Record<string, string> | undefined,
): string | undefined {
  return table?.[expression];
}

/**
 * Resolves an interactive UI handler without treating failed direct lookup as
 * proof of a broken control. This intentionally returns `unknown`/`ambiguous`
 * for dynamic flows such as spread props unless a stronger resolver proves the
 * target.
 */
export function resolveHandler(input: HandlerResolutionInput): HandlerResolutionResult {
  const expression = cleanExpression(input.expression);

  if (input.nativeFormTarget) {
    return resolved({
      kind: "native-form",
      target: input.nativeFormTarget,
      resolver: "native-form-handler-resolver",
      reason: "Native form submission provides the handler target.",
    });
  }

  if (input.serverActionTarget) {
    return resolved({
      kind: "server-action",
      target: input.serverActionTarget,
      resolver: "server-action-handler-resolver",
      reason: "Form/action binding resolves to a server action.",
    });
  }

  if (input.externalTarget) {
    return unresolved({
      kind: "external",
      status: "external",
      candidates: [input.externalTarget],
      resolver: "external-handler-resolver",
      reason: "Handler target is outside the analyzed repository scope.",
    });
  }

  if (input.localHandlers?.includes(expression)) {
    return resolved({
      kind: "direct-identifier",
      target: expression,
      resolver: "direct-handler-resolver",
      reason: `Direct handler identifier '${expression}' resolves in local scope.`,
    });
  }

  const resolverTables: Array<{
    kind: HandlerResolutionKind;
    resolver: string;
    table?: Record<string, string>;
    reason: (target: string) => string;
  }> = [
    {
      kind: "destructured-alias",
      resolver: "destructured-handler-resolver",
      table: input.destructuredAliases,
      reason: (target) => `Destructured handler alias resolves to '${target}'.`,
    },
    {
      kind: "object-property",
      resolver: "object-property-handler-resolver",
      table: input.objectProperties,
      reason: (target) => `Object property handler resolves to '${target}'.`,
    },
    {
      kind: "prop",
      resolver: "prop-handler-resolver",
      table: input.propHandlers,
      reason: (target) => `Prop flow resolves handler to '${target}'.`,
    },
    {
      kind: "context",
      resolver: "context-handler-resolver",
      table: input.contextHandlers,
      reason: (target) => `React context handler resolves to '${target}'.`,
    },
    {
      kind: "hook-return",
      resolver: "hook-return-handler-resolver",
      table: input.hookReturnHandlers,
      reason: (target) => `Hook return value resolves handler to '${target}'.`,
    },
    {
      kind: "higher-order",
      resolver: "higher-order-handler-resolver",
      table: input.higherOrderHandlers,
      reason: (target) => `Higher-order wrapper preserves handler target '${target}'.`,
    },
    {
      kind: "callback-registration",
      resolver: "callback-registration-handler-resolver",
      table: input.callbackRegistrations,
      reason: (target) => `Callback registration resolves handler to '${target}'.`,
    },
    {
      kind: "event-listener",
      resolver: "event-listener-handler-resolver",
      table: input.eventListeners,
      reason: (target) => `Event listener registration resolves handler to '${target}'.`,
    },
    {
      kind: "configuration-object",
      resolver: "configuration-handler-resolver",
      table: input.configurationHandlers,
      reason: (target) => `Configuration object resolves handler to '${target}'.`,
    },
  ];

  for (const table of resolverTables) {
    const target = lookup(expression, table.table);
    if (target) {
      return resolved({
        kind: table.kind,
        target,
        resolver: table.resolver,
        reason: table.reason(target),
      });
    }
  }

  if (expression.startsWith("...") || (input.spreadPropCandidates?.length ?? 0) > 0) {
    const candidates = input.spreadPropCandidates ?? [];
    return unresolved({
      kind: "spread-props",
      status: candidates.length > 1 ? "ambiguous" : "unknown",
      candidates,
      resolver: "spread-props-handler-resolver",
      reason:
        candidates.length > 0
          ? "Spread props may supply the handler; target requires prop-flow resolution."
          : "Spread props may supply the handler, but no concrete candidate was proven.",
    });
  }

  return unresolved({
    kind: "unknown",
    status: "unknown",
    resolver: "indirect-handler-resolver",
    reason:
      "No direct, prop, context, hook, higher-order, callback, event, configuration, native form, or server-action resolver proved the handler target.",
  });
}
