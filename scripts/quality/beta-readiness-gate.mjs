import {
  reportBetaGateError,
  runBetaReadinessGate,
} from "./beta-readiness-gate-core.mjs";

try {
  runBetaReadinessGate();
} catch (error) {
  reportBetaGateError(error);
  process.exit(1);
}
