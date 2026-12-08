import type { AuditV2PatternDetector } from "./detector-contract";
import { secretInSourceV2Detector } from "./secret-in-source-v2";
import { nextPublicLeakV2Detector } from "./next-public-leak-v2";
import { envGitignoreV2Detector } from "./env-gitignore-v2";
import { securityConfigV2Detector } from "./security-headers-detector-v2";
import { privateRouteAuthV2Detector } from "./private-route-auth-detector-v2";
import { serverActionAuthV2Detector } from "./server-action-auth-detector-v2";
import { idorOwnershipV2Detector } from "./idor-ownership-detector-v2";
import { adminRoleV2Detector } from "./admin-role-detector-v2";
import { clientTrustedRoleV2Detector } from "./client-trusted-role-detector-v2";
import { writeValidationV2Detector } from "./write-validation-detector-v2";
import { webhookSignatureV2Detector } from "./webhook-signature-detector-v2";
import { uploadValidationV2Detector } from "./upload-validation-detector-v2";
import { expensiveRateLimitV2Detector } from "./expensive-rate-limit-detector-v2";
import { rawErrorReturnedV2Detector } from "./raw-error-returned-detector-v2";
import { sensitiveConsoleLogV2Detector } from "./sensitive-console-log-detector-v2";
import { supabaseServiceRoleClientV2Detector } from "./supabase-service-role-client-detector-v2";
import { aiPromptInjectionV2Detector } from "./ai-prompt-injection-detector-v2";
import { openRedirectV2Detector } from "./open-redirect-detector-v2";
import { rawSqlInterpolationV2Detector } from "./raw-sql-interpolation-detector-v2";
import { saasAccessControlBoundaryV2Detector } from "./saas-access-control-boundary-detector-v2";
import {
  auditV2PatternRegistry,
  expectedAuditV2PatternIds,
  getAuditV2PatternContract,
  type AuditV2PatternContract,
  type AuditV2PatternId,
} from "./pattern-registry";

export const auditV2PatternDetectors: AuditV2PatternDetector[] = [
  secretInSourceV2Detector,
  nextPublicLeakV2Detector,
  envGitignoreV2Detector,
  privateRouteAuthV2Detector,
  serverActionAuthV2Detector,
  idorOwnershipV2Detector,
  writeValidationV2Detector,
  adminRoleV2Detector,
  webhookSignatureV2Detector,
  clientTrustedRoleV2Detector,
  uploadValidationV2Detector,
  expensiveRateLimitV2Detector,
  rawErrorReturnedV2Detector,
  sensitiveConsoleLogV2Detector,
  supabaseServiceRoleClientV2Detector,
  securityConfigV2Detector,
  aiPromptInjectionV2Detector,
  openRedirectV2Detector,
  rawSqlInterpolationV2Detector,
  saasAccessControlBoundaryV2Detector,
];

export function getRegisteredAuditV2DetectorIds(): AuditV2PatternId[] {
  return auditV2PatternDetectors.map((detector) => detector.patternId);
}

export function assertAuditV2DetectorRegistryIsValid(): void {
  const contractIds = new Set(
    auditV2PatternRegistry.map((pattern) => pattern.patternId),
  );
  const detectorIds = auditV2PatternDetectors.map(
    (detector) => detector.patternId,
  );
  const uniqueDetectorIds = new Set(detectorIds);

  for (const detectorId of detectorIds) {
    if (!contractIds.has(detectorId)) {
      throw new Error(
        `Audit V2 detector ${detectorId} has no pattern contract`,
      );
    }
  }

  if (uniqueDetectorIds.size !== detectorIds.length) {
    throw new Error(
      "Audit V2 detector registry contains duplicate pattern IDs",
    );
  }
}

export function getMissingAuditV2DetectorIds(): AuditV2PatternId[] {
  const detectorIds = new Set(getRegisteredAuditV2DetectorIds());

  return expectedAuditV2PatternIds.filter(
    (patternId) => !detectorIds.has(patternId),
  );
}

export function getAuditV2DetectorContract(
  detector: AuditV2PatternDetector,
): AuditV2PatternContract {
  return getAuditV2PatternContract(detector.patternId);
}
