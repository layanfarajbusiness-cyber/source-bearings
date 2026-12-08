import type { AuditContext } from "./types/audit-context";
import {
  runAuditV2ContractDetectors,
  type AuditV2ContractRunOptions,
  type AuditV2ContractRunResult,
} from "./contract-runner";

export function runAuditV2ContractFromContext(
  context: AuditContext,
  options: Pick<AuditV2ContractRunOptions, "includeCrossFileTaint"> = {},
): AuditV2ContractRunResult {
  return runAuditV2ContractDetectors(context.files, {
    rootDir: context.rootDir,
    includeCrossFileTaint: options.includeCrossFileTaint === true,
  });
}
