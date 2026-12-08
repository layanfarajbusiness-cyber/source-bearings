import type { FileContext } from "../../context/file-context";
import type { Finding } from "../../findings/finding.types";
export type CrossFileRuleContext = {
  rootPath?: string;
  files: FileContext[];
  enabledRuleIds?: string[];
  disabledRuleIds?: string[];
  includeGenerated?: boolean;
};

export type CrossFileDetector = {
  id: string;
  name: string;
  detect: (context: CrossFileRuleContext) => Finding[];
};
