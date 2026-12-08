import type { ConfigurationDetector } from "./configuration-rule-helpers";
import {
  activeFiles,
  asRecord,
  basename,
  createFinding,
  parseJsonSafe,
  pathOf,
  sourceOf,
} from "./configuration-rule-helpers";

export const g008WildcardOrLatestDependencyVersion: ConfigurationDetector = {
    id: "G-008",
    name: "Wildcard or latest dependency version",
    detect(context) {
      return activeFiles(context)
        .filter((file) => basename(pathOf(file)) === "package.json")
        .flatMap((file) => {
          const parsed = parseJsonSafe(sourceOf(file));
          if (!parsed.ok) return [];

          const pkg = asRecord(parsed.value);
          const dependencyGroups = [
            asRecord(pkg.dependencies),
            asRecord(pkg.devDependencies),
            asRecord(pkg.peerDependencies),
            asRecord(pkg.optionalDependencies),
          ];

          const badDependency = dependencyGroups
            .flatMap((group) => Object.entries(group))
            .find(([, version]) => version === "*" || version === "latest");

          if (!badDependency) return [];

          return [
            createFinding({
              ruleId: "G-008",
              title: "Dependency uses wildcard or latest version",
              message: `Dependency ${badDependency[0]} uses an unstable version range such as latest or *.`,
              recommendation:
                "Pin dependencies to explicit compatible ranges so builds remain reproducible.",
              filePath: pathOf(file),
              source: sourceOf(file),
              token: badDependency[0],
            }),
          ];
        });
    },
  };
