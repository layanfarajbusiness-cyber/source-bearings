import {
  QUALITY_FAIL_ON_SEVERITIES,
  QUALITY_OUTPUT_FORMATS,
  QUALITY_SEVERITIES,
  type QualityConfig,
} from "./quality-config.types";
import type { QualityConfigSchema } from "./quality-config-schema.types";

const THRESHOLD_1000 = 1000;
const THRESHOLD_1048576 = 1048576;
const THRESHOLD_20971520 = 20971520;

export const QUALITY_CONFIG_SCHEMA: QualityConfigSchema = {
  title: "Procli Quality Config",
  description:
    "Configuration schema for the procli quality command. This schema describes scan scope, rule behavior, output behavior, and baseline behavior.",
  type: "object",
  additionalProperties: false,
  properties: {
    rootPath: {
      type: "string",
      required: false,
      description: "Project root path to scan.",
      default: ".",
    },

    configPath: {
      type: "string",
      required: false,
      description: "Path to the quality config file when explicitly provided.",
    },

    ignorePath: {
      type: "string",
      required: false,
      description: "Path to a procli ignore file.",
    },

    include: {
      type: "array",
      required: false,
      description: "Glob patterns that define files eligible for quality scanning.",
      default: ["**/*.{ts,tsx,js,jsx,mjs,cjs,json,md,mdx,css,scss,yml,yaml}"],
      items: {
        type: "string",
        description: "Include glob pattern.",
      },
    },

    exclude: {
      type: "array",
      required: false,
      description: "Glob patterns that should be excluded from quality scanning.",
      default: [
        "node_modules/**",
        ".git/**",
        ".next/**",
        "dist/**",
        "build/**",
        "coverage/**",
      ],
      items: {
        type: "string",
        description: "Exclude glob pattern.",
      },
    },

    includeGenerated: {
      type: "boolean",
      required: false,
      description:
        "Whether generated files should be included in the quality scan.",
      default: false,
    },

    includeTests: {
      type: "boolean",
      required: false,
      description:
        "Whether test files should be included in the quality scan.",
      default: true,
    },

    maxFileSizeBytes: {
      type: "number",
      required: false,
      description:
        "Maximum file size allowed for scanning. Larger files are skipped.",
      default: THRESHOLD_1048576,
      minimum: THRESHOLD_1000,
      maximum: THRESHOLD_20971520,
    },

    failOnSeverity: {
      type: "string",
      required: false,
      description:
        "Minimum finding severity that should cause the command to fail.",
      default: "critical",
      enum: [...QUALITY_FAIL_ON_SEVERITIES],
    },

    enabledRules: {
      type: "array",
      required: false,
      description:
        "Optional allow-list of rule IDs. When empty, all non-disabled rules are eligible.",
      default: [],
      items: {
        type: "string",
        description: "Rule ID to enable.",
      },
    },

    disabledRules: {
      type: "array",
      required: false,
      description: "Rule IDs that should not run.",
      default: [],
      items: {
        type: "string",
        description: "Rule ID to disable.",
      },
    },

    ruleOverrides: {
      type: "object",
      required: false,
      description:
        "Per-rule overrides for enablement, severity, and rule-specific options.",
      default: {},
      additionalProperties: {
        type: "object",
        description: "Override for one quality rule.",
        properties: {
          enabled: {
            type: "boolean",
            required: false,
            description: "Whether this rule is enabled.",
          },
          severity: {
            type: "string",
            required: false,
            description: "Override severity for this rule.",
            enum: [...QUALITY_SEVERITIES],
          },
          options: {
            type: "object",
            required: false,
            description: "Rule-specific options.",
            additionalProperties: true,
          },
        },
        additionalProperties: false,
      },
    },

    output: {
      type: "object",
      required: false,
      description: "Output rendering and report-writing configuration.",
      properties: {
        formats: {
          type: "array",
          required: false,
          description: "Report formats to render.",
          default: ["terminal"],
          items: {
            type: "string",
            description: "Output format.",
            enum: [...QUALITY_OUTPUT_FORMATS],
          },
        },
        writeToFile: {
          type: "boolean",
          required: false,
          description: "Whether reports should be written to disk.",
          default: false,
        },
        outputDir: {
          type: "string",
          required: false,
          description: "Directory where report files should be written.",
          default: ".procli/quality",
        },
        prettyJson: {
          type: "boolean",
          required: false,
          description: "Whether JSON output should be formatted for readability.",
          default: true,
        },
      },
      additionalProperties: false,
    },

    baseline: {
      type: "object",
      required: false,
      description:
        "Baseline configuration used to compare current findings against a stored quality baseline.",
      properties: {
        enabled: {
          type: "boolean",
          required: false,
          description: "Whether baseline comparison is enabled.",
          default: false,
        },
        path: {
          type: "string",
          required: false,
          description: "Path to the baseline file.",
          default: ".procli/quality/baseline.json",
        },
        update: {
          type: "boolean",
          required: false,
          description:
            "Whether the baseline file should be updated from the current scan.",
          default: false,
        },
      },
      additionalProperties: false,
    },

    version: {
      type: "string",
      required: false,
      description: "Quality config version.",
      default: "1",
    },

    files: {
      type: "object",
      required: false,
      description: "Nested file scanning settings.",
      additionalProperties: true,
    },

    rules: {
      type: "object",
      required: false,
      description: "Per-rule enablement and severity overrides.",
      additionalProperties: true,
    },

    categories: {
      type: "object",
      required: false,
      description: "Per-category enablement and severity overrides.",
      additionalProperties: true,
    },

    defaultSeverityOverrides: {
      type: "object",
      required: false,
      description: "Default severity overrides by rule category.",
      additionalProperties: true,
    },

    includeHeuristicRules: {
      type: "boolean",
      required: false,
      description: "Whether heuristic rules are enabled.",
      default: true,
    },

    includeExperimentalRules: {
      type: "boolean",
      required: false,
      description: "Whether experimental rules are enabled.",
      default: false,
    },

    recommendations: {
      type: "object",
      required: false,
      description: "Recommendation output settings.",
      additionalProperties: true,
    },

    scoring: {
      type: "object",
      required: false,
      description: "Scoring weights and thresholds.",
      additionalProperties: true,
    },
  },
};

void (QUALITY_CONFIG_SCHEMA satisfies {
  properties: Record<keyof QualityConfig, unknown>;
});
