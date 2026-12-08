export function isCiEnvironment(): boolean {
  return Boolean(process.env.CI || process.env.GITHUB_ACTIONS);
}

export function getQualityNodeEnvironment(): string | undefined {
  return process.env.NODE_ENV;
}

export function isTestEnvironment(): boolean {
  return getQualityNodeEnvironment() === "test";
}

export function hasNoColorEnvironment(): boolean {
  return Boolean(process.env.NO_COLOR);
}

export function hasForceColorEnvironment(): boolean {
  return Boolean(process.env.FORCE_COLOR);
}

export function areQualityRulesDisabledByEnvironment(): boolean {
  return process.env.PROCLI_QUALITY_DISABLE_RULES === "1";
}
