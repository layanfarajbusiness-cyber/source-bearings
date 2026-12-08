import type { UiDetector } from "./u-rule-helpers";
import {
  activeFiles,
  countMatches,
  createFinding,
  maxJsxDepth,
  pathOf,
  sourceOf,
  stripTags,
} from "./u-rule-helpers";
const ICONBUTTON_TEXT = "IconButton";

type ButtonBlock = {
  opening: string;
  block: string;
  tagName: string;
};

export const u001ButtonIsMissingAccessibleLabel: UiDetector = {
    id: "U-001",
    name: "Button is missing accessible label",
    detect(context) {
      return activeFiles(context).flatMap((file) => {
        const source = sourceOf(file);
        const filePath = pathOf(file);
        const customIconButton = findUnlabelledCustomIconButton(source);
        if (customIconButton) {
          return [
            createFinding({
              ruleId: "U-001",
              filePath,
              source,
              token: `<${customIconButton.tagName}`,
              title: "Button is missing accessible text",
              message:
                "A button contains only non-text content and has no aria-label or visible accessible text.",
              recommendation:
                "Add visible text, aria-label, or aria-labelledby so assistive technologies can identify the action.",
            }),
          ];
        }

        const buttonBlocks = getButtonBlocks(source);

        for (const block of buttonBlocks) {
          const opening = block.opening;
          const hasAccessibleName =
            /\baria-label\s*=|\baria-labelledby\s*=|\btitle\s*=/i.test(opening);
          const text = stripTags(block.block).trim();
          const isNativeButton = block.tagName.toLowerCase() === "button";
          const isCustomIconButton =
            block.tagName === ICONBUTTON_TEXT ||
            (block.tagName === "Button" && containsIconOnlyContent(block.block));

          if (!hasAccessibleName && (text.length === 0 || (!isNativeButton && isCustomIconButton))) {
            return [
              createFinding({
                ruleId: "U-001",
                filePath,
                source,
                token: `<${block.tagName}`,
                title: "Button is missing accessible text",
                message:
                  "A button contains only non-text content and has no aria-label or visible accessible text.",
                recommendation:
                  "Add visible text, aria-label, or aria-labelledby so assistive technologies can identify the action.",
              }),
            ];
          }
        }

        return [];
      });
    },
  };

function getButtonBlocks(source: string): ButtonBlock[] {
  const blocks: ButtonBlock[] = [];
  const nativeButtonRe = /<button\b[^>]*>[\s\S]*?<\/button>/g;
  let nativeMatch: RegExpExecArray | null;

  while ((nativeMatch = nativeButtonRe.exec(source)) !== null) {
    const block = nativeMatch[0];
    blocks.push({
      opening: block.match(/<button\b[^>]*>/i)?.[0] ?? "<button",
      block,
      tagName: "button",
    });
  }

  const customButtonRe = /<(Button|IconButton)\b[^>]*(?:\/>|>[\s\S]*?<\/\1>)/g;
  let match: RegExpExecArray | null;

  while ((match = customButtonRe.exec(source)) !== null) {
    const block = match[0];
    const tagName = match[1] ?? "Button";

    blocks.push({
      opening: block.match(new RegExp(`<${tagName}\\b[^>]*>`, "i"))?.[0] ?? `<${tagName}`,
      block,
      tagName,
    });
  }

  return blocks;
}

function containsIconOnlyContent(block: string): boolean {
  if (!/<(?:svg|Icon|[A-Z][A-Za-z0-9_]*Icon)\b/i.test(block)) {
    return false;
  }

  return !/>[^<>{}]*[A-Za-z0-9][^<>{}]*</.test(block);
}

function findUnlabelledCustomIconButton(source: string): ButtonBlock | undefined {
  const customButtonRe =
    /<IconButton\b[^>]*\/>|<IconButton\b[\s\S]*?<\/IconButton>|<Button\b[\s\S]*?<\/Button>/g;
  let match: RegExpExecArray | null;

  while ((match = customButtonRe.exec(source)) !== null) {
    const block = match[0];
    const tagName = block.startsWith("<IconButton") ? ICONBUTTON_TEXT : "Button";
    const opening = block.match(new RegExp(`<${tagName}\\b[\\s\\S]*?(?:>|/>)`, "i"))?.[0] ?? `<${tagName}`;

    if (/\baria-label\s*=|\baria-labelledby\s*=|\btitle\s*=/i.test(opening)) {
      continue;
    }

    if (tagName === ICONBUTTON_TEXT || containsIconOnlyContent(block)) {
      return {
        opening,
        block,
        tagName,
      };
    }
  }

  return undefined;
}
