export type VercelConfigFile = {
  path: string;
  content: string;
};

export type VercelHeader = {
  key: string;
  value: string;
};

export type VercelHeaderRule = {
  source: string;
  headers: VercelHeader[];
  line: number;
  text: string;
};

export type VercelRedirectRule = {
  source: string;
  destination: string;
  permanent?: boolean;
  statusCode?: number;
  line: number;
  text: string;
};

export type VercelRewriteRule = {
  source: string;
  destination: string;
  line: number;
  text: string;
};

export type VercelConfigRiskKind =
  | "missing_security_header"
  | "unsafe_csp"
  | "overbroad_cors"
  | "sensitive_env_exposed"
  | "unsafe_redirect"
  | "external_rewrite"
  | "function_timeout_too_high"
  | "public_api_without_headers"
  | "dangerous_powered_by_header";

export type VercelConfigRisk = {
  kind: VercelConfigRiskKind;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  line: number;
  text: string;
  reason: string;
  headerKey?: string;
};

export type VercelConfigModel = {
  filePath: string;
  headers: VercelHeaderRule[];
  redirects: VercelRedirectRule[];
  rewrites: VercelRewriteRule[];
  configuredSecurityHeaders: string[];
  missingSecurityHeaders: string[];
  risks: VercelConfigRisk[];
  summary: VercelConfigSummary;
};

export type VercelConfigSummary = {
  headerRuleCount: number;
  redirectRuleCount: number;
  rewriteRuleCount: number;
  configuredHeaderCount: number;
  missingHeaderCount: number;
  riskCount: number;
  criticalRiskCount: number;
  highRiskCount: number;
  warningRiskCount: number;
  infoRiskCount: number;
};
