import {
  Node,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type SourceFile,
} from "ts-morph";
const DATABASE_QUERY_ID = "database_query";
const DATABASE_READ_ID = "database_read";

const SEQUELIZE_TEXT = "sequelize";
const ANTHROPIC_TEXT = "anthropic";
const SENDGRID_TEXT = "sendgrid";
const SUPABASE_TEXT = "supabase";
const DATABASE_WRITE = "database_write";

export type CallSemanticKind =
  | "database_write"
  | "database_read"
  | "database_query"
  | "raw_sql"
  | "ai_call"
  | "email_call"
  | "sms_call"
  | "payment_call"
  | "log"
  | "crypto_operation"
  | "builder_operation"
  | "application_call"
  | "unknown";

export type CallSemanticConfidence = "low" | "medium" | "high";

export type CallSemanticClassification = {
  kind: CallSemanticKind;
  provider: string;
  receiverName: string;
  methodName: string;
  callChain: string[];
  confidence: CallSemanticConfidence;
  evidence: string[];
};

type CallFacts = {
  callText: string;
  expressionText: string;
  receiverName: string;
  methodName: string;
  callChain: string[];
  importSources: string[];
  argumentTexts: string[];
};

const PRISMA_WRITE_METHODS = new Set([
  "create",
  "createMany",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
]);

const DATABASE_WRITE_METHODS = new Set([
  ...PRISMA_WRITE_METHODS,
  "insert",
  "set",
  "push",
  "save",
  "destroy",
  "remove",
]);

const DATABASE_READ_METHODS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "findOne",
  "findById",
  "select",
  "get",
]);

const RAW_SQL_METHODS = new Set([
  "$queryRawUnsafe",
  "$executeRawUnsafe",
  "queryRawUnsafe",
  "executeRawUnsafe",
]);

const CRYPTO_RECEIVERS = new Set([
  "hash",
  "hmac",
  "cipher",
  "decipher",
  "sign",
  "verify",
  "hasher",
  "digest",
]);

const DATABASE_RECEIVERS = new Set([
  "db",
  "database",
  "prisma",
  SEQUELIZE_TEXT,
  "knex",
  "typeorm",
  "repository",
  "repo",
  "pool",
  "client",
]);

const LOGGER_RECEIVERS = new Set([
  "console",
  "logger",
  "log",
  "pino",
  "winston",
]);

const BUILDER_RECEIVERS = new Set(["builder", "queryBuilder", "querybuilder"]);

export function classifyCallSemantics(
  callExpression: CallExpression,
): CallSemanticClassification {
  const facts = collectCallFacts(callExpression);

  return (
    classifyDirectAiSdkHelper(facts) ??
    classifyRawSql(facts) ??
    classifyCrypto(facts) ??
    classifyAi(facts) ??
    classifyPayment(facts) ??
    classifyEmail(facts) ??
    classifySms(facts) ??
    classifyLogging(facts) ??
    classifySupabase(facts) ??
    classifyPrisma(facts) ??
    classifyNodePostgres(facts) ??
    classifyKnownDatabase(facts) ??
    classifyBuilder(facts) ??
    classifyApplicationCall(facts)
  );
}

function collectCallFacts(callExpression: CallExpression): CallFacts {
  const expression = callExpression.getExpression();
  const callChain = extractCallChain(expression);
  const receiverName = callChain[0] ?? "";
  const methodName = callChain.at(-1) ?? expression.getText();
  const sourceFile = callExpression.getSourceFile();

  return {
    callText: callExpression.getText(),
    expressionText: expression.getText(),
    receiverName,
    methodName,
    callChain,
    importSources: collectRelevantImportSources(sourceFile, receiverName),
    argumentTexts: callExpression
      .getArguments()
      .map((argument) => argument.getText()),
  };
}

function classifyRawSql(facts: CallFacts): CallSemanticClassification | null {
  if (!RAW_SQL_METHODS.has(facts.methodName)) {
    return null;
  }

  const provider = inferProvider(facts, [
    ["prisma", "prisma"],
    [SEQUELIZE_TEXT, SEQUELIZE_TEXT],
    ["knex", "knex"],
  ]);

  return buildClassification(facts, {
    kind: "raw_sql",
    provider,
    confidence: provider === "unknown" ? "medium" : "high",
    evidence: [
      `Unsafe raw SQL method ${facts.methodName} was called.`,
      ...providerEvidence(provider),
    ],
  });
}

function classifyCrypto(facts: CallFacts): CallSemanticClassification | null {
  const normalizedReceiver = facts.receiverName.toLowerCase();
  const normalizedExpression = facts.expressionText.toLowerCase();
  const importedFromCrypto = facts.importSources.some(
    (source) =>
      source === "crypto" ||
      source === "node:crypto" ||
      source.includes("crypto"),
  );

  const receiverLooksCrypto =
    CRYPTO_RECEIVERS.has(normalizedReceiver) ||
    /(?:^|\.)(hash|hmac|cipher|decipher|sign|verify)\./i.test(
      normalizedExpression,
    );

  if (
    facts.methodName !== "update" ||
    (!receiverLooksCrypto && !importedFromCrypto)
  ) {
    return null;
  }

  return buildClassification(facts, {
    kind: "crypto_operation",
    provider: "crypto",
    confidence: receiverLooksCrypto ? "high" : "medium",
    evidence: [
      `Receiver ${facts.receiverName || facts.expressionText} identifies a cryptographic operation.`,
      "Cryptographic update() calls are not database writes.",
    ],
  });
}

function classifyDirectAiSdkHelper(
  facts: CallFacts,
): CallSemanticClassification | null {
  const directAiHelpers = new Set([
    "generateText",
    "generateObject",
    "streamText",
    "streamObject",
    "embed",
    "embedMany",
  ]);
  if (facts.callChain.length !== 1 || !directAiHelpers.has(facts.methodName)) {
    return null;
  }
  return buildClassification(facts, {
    kind: "ai_call",
    provider: "ai-sdk",
    confidence: "high",
    evidence: [
      `Direct AI SDK helper ${facts.methodName} was recognized.`,
      "The call performs model generation or embedding without a provider-qualified receiver.",
    ],
  });
}

function classifyAi(facts: CallFacts): CallSemanticClassification | null {
  const provider = inferProvider(facts, [
    ["openai", "openai"],
    ["@ai-sdk/openai", "openai"],
    [ANTHROPIC_TEXT, ANTHROPIC_TEXT],
    ["@anthropic-ai/sdk", ANTHROPIC_TEXT],
    ["groq", "groq"],
    ["@google/generative-ai", "google-ai"],
    ["google.generativeai", "google-ai"],
  ]);

  const chain = normalizedChain(facts);

  const looksLikeAiCall =
    provider !== "unknown" &&
    (["create", "generateContent", "generateText", "streamText"].includes(
      facts.methodName,
    ) ||
      chain.includes("chat.completions.create") ||
      chain.includes("responses.create") ||
      chain.includes("messages.create"));

  if (!looksLikeAiCall) {
    return null;
  }

  return buildClassification(facts, {
    kind: "ai_call",
    provider,
    confidence: provider === "unknown" ? "medium" : "high",
    evidence: [
      `Call chain ${facts.callChain.join(".")} matches an AI-provider operation.`,
      ...providerEvidence(provider),
    ],
  });
}

function classifyPayment(facts: CallFacts): CallSemanticClassification | null {
  const provider = inferProvider(facts, [
    ["stripe", "stripe"],
    ["paypal", "paypal"],
    ["adyen", "adyen"],
    ["braintree", "braintree"],
    ["paddle", "paddle"],
  ]);

  if (provider === "unknown") {
    return null;
  }

  const chain = normalizedChain(facts);

  const paymentSignal =
    /(payment|paymentintent|checkout|charge|subscription|invoice|refund)/i.test(
      chain,
    );

  if (
    !paymentSignal ||
    !["create", "capture", "confirm", "refund", "pay"].includes(
      facts.methodName,
    )
  ) {
    return null;
  }

  return buildClassification(facts, {
    kind: "payment_call",
    provider,
    confidence: "high",
    evidence: [
      `Call chain ${facts.callChain.join(".")} matches a payment-provider action.`,
      ...providerEvidence(provider),
    ],
  });
}

function classifyEmail(facts: CallFacts): CallSemanticClassification | null {
  const provider = inferProvider(facts, [
    ["resend", "resend"],
    [SENDGRID_TEXT, SENDGRID_TEXT],
    ["@sendgrid/mail", SENDGRID_TEXT],
    ["postmark", "postmark"],
    ["nodemailer", "nodemailer"],
  ]);

  const chain = normalizedChain(facts);

  if (
    provider === "unknown" ||
    !(
      facts.methodName === "send" ||
      facts.methodName === "sendEmail" ||
      chain.includes("emails.send")
    )
  ) {
    return null;
  }

  return buildClassification(facts, {
    kind: "email_call",
    provider,
    confidence: "high",
    evidence: [
      `Call chain ${facts.callChain.join(".")} matches an email-provider operation.`,
      ...providerEvidence(provider),
    ],
  });
}

function classifySms(facts: CallFacts): CallSemanticClassification | null {
  const provider = inferProvider(facts, [
    ["twilio", "twilio"],
    ["vonage", "vonage"],
    ["nexmo", "vonage"],
  ]);

  const chain = normalizedChain(facts);

  if (
    provider === "unknown" ||
    !(facts.methodName === "send" || chain.includes("messages.create"))
  ) {
    return null;
  }

  return buildClassification(facts, {
    kind: "sms_call",
    provider,
    confidence: "high",
    evidence: [
      `Call chain ${facts.callChain.join(".")} matches an SMS-provider operation.`,
      ...providerEvidence(provider),
    ],
  });
}

function classifyLogging(facts: CallFacts): CallSemanticClassification | null {
  const receiver = facts.receiverName.toLowerCase();

  if (
    !LOGGER_RECEIVERS.has(receiver) ||
    !["log", "error", "warn", "info", "debug", "trace", "fatal"].includes(
      facts.methodName,
    )
  ) {
    return null;
  }

  const provider = receiver === "console" ? "console" : "logger";

  return buildClassification(facts, {
    kind: "log",
    provider,
    confidence: receiver === "console" ? "high" : "medium",
    evidence: [
      `Receiver ${facts.receiverName} is recognized as a logging receiver.`,
      `Method ${facts.methodName} is a logging operation.`,
    ],
  });
}

function classifySupabase(facts: CallFacts): CallSemanticClassification | null {
  const provider = inferProvider(facts, [
    [SUPABASE_TEXT, SUPABASE_TEXT],
    ["@supabase/supabase-js", SUPABASE_TEXT],
  ]);

  if (provider === "unknown") {
    return null;
  }

  if (["insert", "update", "upsert", "delete"].includes(facts.methodName)) {
    return buildClassification(facts, {
      kind: DATABASE_WRITE,
      provider,
      confidence: "high",
      evidence: [
        `Supabase call chain ends in database mutation ${facts.methodName}.`,
        ...providerEvidence(provider),
      ],
    });
  }

  if (["select", "single", "maybeSingle"].includes(facts.methodName)) {
    return buildClassification(facts, {
      kind: DATABASE_READ_ID,
      provider,
      confidence: "high",
      evidence: [
        `Supabase call chain ends in database read ${facts.methodName}.`,
        ...providerEvidence(provider),
      ],
    });
  }

  return null;
}

function classifyPrisma(facts: CallFacts): CallSemanticClassification | null {
  const provider = inferProvider(facts, [
    ["prisma", "prisma"],
    ["@prisma/client", "prisma"],
  ]);

  if (provider === "unknown") {
    return null;
  }

  if (PRISMA_WRITE_METHODS.has(facts.methodName)) {
    return buildClassification(facts, {
      kind: DATABASE_WRITE,
      provider,
      confidence: "high",
      evidence: [
        `Prisma receiver calls mutation method ${facts.methodName}.`,
        ...providerEvidence(provider),
      ],
    });
  }

  if (DATABASE_READ_METHODS.has(facts.methodName)) {
    return buildClassification(facts, {
      kind: DATABASE_READ_ID,
      provider,
      confidence: "high",
      evidence: [
        `Prisma receiver calls read method ${facts.methodName}.`,
        ...providerEvidence(provider),
      ],
    });
  }

  return null;
}

function classifyNodePostgres(
  facts: CallFacts,
): CallSemanticClassification | null {
  if (facts.methodName !== "query") {
    return null;
  }

  const receiver = facts.receiverName.toLowerCase();
  const importedFromPg = facts.importSources.some(
    (source) => source === "pg" || source.startsWith("pg/"),
  );

  if (
    !importedFromPg &&
    receiver !== "pool" &&
    receiver !== "pg" &&
    receiver !== "postgres"
  ) {
    return null;
  }

  return buildClassification(facts, {
    kind: DATABASE_QUERY_ID,
    provider: "node-postgres",
    confidence: importedFromPg ? "high" : "medium",
    evidence: [
      `Receiver ${facts.receiverName} and query() indicate node-postgres semantics.`,
      facts.argumentTexts.length > 1
        ? "Query call includes a separate values argument."
        : "Query call does not expose enough argument evidence to prove parameterization.",
    ],
  });
}

function classifyKnownDatabase(
  facts: CallFacts,
): CallSemanticClassification | null {
  const receiver = facts.receiverName.toLowerCase();
  const knownReceiver =
    DATABASE_RECEIVERS.has(receiver) ||
    /(?:db|database|repository|repo|prisma|sequelize|knex)$/i.test(receiver);

  if (!knownReceiver) {
    return null;
  }

  if (DATABASE_WRITE_METHODS.has(facts.methodName)) {
    return buildClassification(facts, {
      kind: DATABASE_WRITE,
      provider: inferGenericDatabaseProvider(facts),
      confidence:
        receiver === "db" || receiver === "database" ? "medium" : "high",
      evidence: [
        `Receiver ${facts.receiverName} looks database-backed.`,
        `Method ${facts.methodName} is a recognized mutation operation.`,
      ],
    });
  }

  if (DATABASE_READ_METHODS.has(facts.methodName)) {
    return buildClassification(facts, {
      kind: DATABASE_READ_ID,
      provider: inferGenericDatabaseProvider(facts),
      confidence: "medium",
      evidence: [
        `Receiver ${facts.receiverName} looks database-backed.`,
        `Method ${facts.methodName} is a recognized read operation.`,
      ],
    });
  }

  if (facts.methodName === "query") {
    return buildClassification(facts, {
      kind: DATABASE_QUERY_ID,
      provider: inferGenericDatabaseProvider(facts),
      confidence: "medium",
      evidence: [
        `Receiver ${facts.receiverName} looks database-backed.`,
        "The call uses query(), but SQL safety requires separate argument analysis.",
      ],
    });
  }

  return null;
}

function classifyBuilder(facts: CallFacts): CallSemanticClassification | null {
  const receiver = facts.receiverName.toLowerCase();

  if (!BUILDER_RECEIVERS.has(receiver) && !receiver.endsWith("builder")) {
    return null;
  }

  return buildClassification(facts, {
    kind: "builder_operation",
    provider: "unknown",
    confidence: "medium",
    evidence: [
      `Receiver ${facts.receiverName} looks like a builder rather than a confirmed execution client.`,
      "A method name alone does not prove database execution.",
    ],
  });
}

function classifyApplicationCall(facts: CallFacts): CallSemanticClassification {
  return buildClassification(facts, {
    kind: "application_call",
    provider: "unknown",
    confidence: "low",
    evidence: [
      `No known SDK, database, crypto, logging, or provider identity was proven for ${facts.expressionText}.`,
      "The method name is treated as an application call instead of being guessed from vocabulary alone.",
    ],
  });
}

function buildClassification(
  facts: CallFacts,
  classification: {
    kind: CallSemanticKind;
    provider: string;
    confidence: CallSemanticConfidence;
    evidence: string[];
  },
): CallSemanticClassification {
  return {
    kind: classification.kind,
    provider: classification.provider,
    receiverName: facts.receiverName,
    methodName: facts.methodName,
    callChain: facts.callChain,
    confidence: classification.confidence,
    evidence: classification.evidence,
  };
}

function extractCallChain(expression: Expression): string[] {
  if (Node.isIdentifier(expression)) {
    return [expression.getText()];
  }

  if (Node.isPropertyAccessExpression(expression)) {
    return [
      ...extractCallChain(expression.getExpression()),
      expression.getName(),
    ];
  }

  if (Node.isElementAccessExpression(expression)) {
    const argument = expression.getArgumentExpression();

    return [
      ...extractCallChain(expression.getExpression()),
      argument?.getText().replace(/^["'`]|["'`]$/g, "") ?? "[]",
    ];
  }

  if (Node.isCallExpression(expression)) {
    return extractCallChain(expression.getExpression());
  }

  if (
    Node.isParenthesizedExpression(expression) ||
    Node.isAwaitExpression(expression) ||
    Node.isNonNullExpression(expression)
  ) {
    return extractCallChain(expression.getExpression());
  }

  return expression
    .getText()
    .split(".")
    .map((part) => part.trim())
    .filter(Boolean);
}

function collectRelevantImportSources(
  sourceFile: SourceFile,
  receiverName: string,
): string[] {
  const sources = new Set<string>();

  for (const declaration of sourceFile.getImportDeclarations()) {
    const moduleSpecifier = declaration.getModuleSpecifierValue();
    const defaultImport = declaration.getDefaultImport();

    if (defaultImport?.getText() === receiverName) {
      sources.add(moduleSpecifier);
    }

    const namespaceImport = declaration.getNamespaceImport();

    if (namespaceImport?.getText() === receiverName) {
      sources.add(moduleSpecifier);
    }

    for (const namedImport of declaration.getNamedImports()) {
      const localName =
        namedImport.getAliasNode()?.getText() ??
        namedImport.getNameNode().getText();

      if (localName === receiverName) {
        sources.add(moduleSpecifier);
      }
    }
  }

  collectConstructorOrigin(sourceFile, receiverName, sources);
  collectFactoryOrigin(sourceFile, receiverName, sources);

  return [...sources];
}

function collectConstructorOrigin(
  sourceFile: SourceFile,
  receiverName: string,
  sources: Set<string>,
): void {
  const declaration = sourceFile
    .getVariableDeclarations()
    .find((item) => item.getName() === receiverName);

  const initializer = declaration?.getInitializer();

  if (!initializer || !Node.isNewExpression(initializer)) {
    return;
  }

  const constructorName = initializer.getExpression().getText();

  for (const importDeclaration of sourceFile.getImportDeclarations()) {
    const moduleSpecifier = importDeclaration.getModuleSpecifierValue();

    const defaultImport = importDeclaration.getDefaultImport();

    if (defaultImport?.getText() === constructorName) {
      sources.add(moduleSpecifier);
    }

    for (const namedImport of importDeclaration.getNamedImports()) {
      const localName =
        namedImport.getAliasNode()?.getText() ??
        namedImport.getNameNode().getText();

      if (localName === constructorName) {
        sources.add(moduleSpecifier);
      }
    }
  }
}

function collectFactoryOrigin(
  sourceFile: SourceFile,
  receiverName: string,
  sources: Set<string>,
): void {
  const declaration = sourceFile
    .getVariableDeclarations()
    .find((item) => item.getName() === receiverName);

  const initializer = declaration?.getInitializer();

  if (!initializer || !Node.isCallExpression(initializer)) {
    return;
  }

  const factoryExpression = initializer.getExpression();
  const factoryName = factoryExpression.getText();

  for (const importDeclaration of sourceFile.getImportDeclarations()) {
    const moduleSpecifier = importDeclaration.getModuleSpecifierValue();

    for (const namedImport of importDeclaration.getNamedImports()) {
      const localName =
        namedImport.getAliasNode()?.getText() ??
        namedImport.getNameNode().getText();

      if (localName === factoryName) {
        sources.add(moduleSpecifier);
      }
    }
  }
}

function inferProvider(
  facts: CallFacts,
  providerSignals: ReadonlyArray<readonly [string, string]>,
): string {
  const haystack = [
    facts.expressionText,
    facts.receiverName,
    facts.callChain.join("."),
    ...facts.importSources,
  ]
    .join("\n")
    .toLowerCase();

  for (const [signal, provider] of providerSignals) {
    if (haystack.includes(signal.toLowerCase())) {
      return provider;
    }
  }

  return "unknown";
}

function inferGenericDatabaseProvider(facts: CallFacts): string {
  const receiver = facts.receiverName.toLowerCase();

  if (receiver.includes("prisma")) return "prisma";
  if (receiver.includes(SEQUELIZE_TEXT)) return SEQUELIZE_TEXT;
  if (receiver.includes("knex")) return "knex";
  if (receiver === "pool") return "node-postgres";

  return "database";
}

function normalizedChain(facts: CallFacts): string {
  return facts.callChain.join(".").toLowerCase();
}

function providerEvidence(provider: string): string[] {
  if (provider === "unknown") {
    return ["No concrete SDK origin was proven."];
  }

  return [`Provider identity resolved as ${provider}.`];
}
