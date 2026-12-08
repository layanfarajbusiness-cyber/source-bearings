import { describe, expect, test } from "vitest";
import {
  classifyFile,
  classifyFiles,
} from "@procli/audit/engine/classifier";
import { FileRole, type ScannedFile } from "@procli/audit/types/file-role";

describe("classifyFile", () => {
  test("classifies app API route by path", () => {
    const file = makeFile({
      path: "src/app/api/users/route.ts",
      fileName: "route.ts",
      content: "export async function GET() {}",
    });

    expect(classifyFile(file)).toContain(FileRole.API_ROUTE);
  });

  test("classifies API route by exported HTTP handler even outside api path", () => {
    const file = makeFile({
      path: "src/routes/users.ts",
      fileName: "users.ts",
      content: "export async function POST(request: Request) {}",
    });

    expect(classifyFile(file)).toContain(FileRole.API_ROUTE);
  });

  test("classifies server action when use server directive is first meaningful line", () => {
    const file = makeFile({
      path: "src/app/actions.ts",
      fileName: "actions.ts",
      content: `
        // comment

        "use server";

        export async function saveUser() {}
      `,
    });

    expect(classifyFile(file)).toContain(FileRole.SERVER_ACTION);
  });

  test("classifies server action when use server appears inside the file", () => {
    const file = makeFile({
      path: "src/app/actions.ts",
      fileName: "actions.ts",
      content: `
        export async function saveUser() {
          "use server";
        }
      `,
    });

    expect(classifyFile(file)).toContain(FileRole.SERVER_ACTION);
  });

  test("classifies app page", () => {
    const file = makeFile({
      path: "src/app/dashboard/page.tsx",
      fileName: "page.tsx",
      content: "export default function Page() { return <main />; }",
    });

    expect(classifyFile(file)).toContain(FileRole.PAGE);
  });

  test("classifies pages router page", () => {
    const file = makeFile({
      path: "src/pages/account.tsx",
      fileName: "account.tsx",
      content: "export default function Account() { return <main />; }",
    });

    expect(classifyFile(file)).toContain(FileRole.PAGE);
  });

  test("does not classify api file as page", () => {
    const file = makeFile({
      path: "src/app/api/users/route.ts",
      fileName: "route.ts",
      content: "export async function GET() {}",
    });

    expect(classifyFile(file)).not.toContain(FileRole.PAGE);
  });

  test("classifies component by components path", () => {
    const file = makeFile({
      path: "src/components/UserCard.tsx",
      fileName: "UserCard.tsx",
      content: "export function UserCard() { return <div />; }",
    });

    expect(classifyFile(file)).toContain(FileRole.COMPONENT);
  });

  test("classifies component by JSX and PascalCase function", () => {
    const file = makeFile({
      path: "src/ui/Card.tsx",
      fileName: "Card.tsx",
      content: "export function Card() { return <section />; }",
    });

    expect(classifyFile(file)).toContain(FileRole.COMPONENT);
  });

  test("classifies middleware file", () => {
    const file = makeFile({
      path: "middleware.ts",
      fileName: "middleware.ts",
      content: "export function middleware() {}",
    });

    expect(classifyFile(file)).toContain(FileRole.MIDDLEWARE);
  });

  test("classifies Next proxy file as middleware", () => {
    const file = makeFile({
      path: "src/proxy.ts",
      fileName: "proxy.ts",
      content: "export default function proxy() {}",
    });

    expect(classifyFile(file)).toContain(FileRole.MIDDLEWARE);
  });

  test("classifies config files", () => {
    const files = [
      makeFile({
        path: ".env.local",
        fileName: ".env.local",
        content: "SECRET=value",
      }),
      makeFile({
        path: ".gitignore",
        fileName: ".gitignore",
        content: ".env.local",
      }),
      makeFile({
        path: "package.json",
        fileName: "package.json",
        content: "{}",
      }),
      makeFile({
        path: "next.config.ts",
        fileName: "next.config.ts",
        content: "export default {};",
      }),
    ];

    for (const file of files) {
      expect(classifyFile(file)).toContain(FileRole.CONFIG);
    }
  });

  test("classifies service file by service path and exported async function", () => {
    const file = makeFile({
      path: "src/lib/users.ts",
      fileName: "users.ts",
      content: "export async function getUser() {}",
    });

    expect(classifyFile(file)).toContain(FileRole.SERVICE);
  });

  test("classifies service file by exported async const", () => {
    const file = makeFile({
      path: "src/services/billing.ts",
      fileName: "billing.ts",
      content: "export const chargeUser = async () => {};",
    });

    expect(classifyFile(file)).toContain(FileRole.SERVICE);
  });

  test("does not classify non-exported helper as service", () => {
    const file = makeFile({
      path: "src/lib/internal.ts",
      fileName: "internal.ts",
      content: "const helper = async () => {};",
    });

    expect(classifyFile(file)).not.toContain(FileRole.SERVICE);
  });

  test("classifies auth config by path", () => {
    const file = makeFile({
      path: "src/auth/config.ts",
      fileName: "config.ts",
      content: "export const authConfig = {};",
    });

    expect(classifyFile(file)).toContain(FileRole.AUTH_CONFIG);
  });

  test("classifies auth config by auth imports and helper usage", () => {
    const file = makeFile({
      path: "src/lib/session.ts",
      fileName: "session.ts",
      content: `
        import { auth } from "@clerk/nextjs/server";

        export async function getSession() {
          return auth();
        }
      `,
    });

    const roles = classifyFile(file);

    expect(roles).toContain(FileRole.AUTH_CONFIG);
    expect(roles).toContain(FileRole.SERVICE);
  });

  test("classifies unknown file when no role matches", () => {
    const file = makeFile({
      path: "src/random/constants.ts",
      fileName: "constants.ts",
      content: "export const value = 1;",
    });

    expect(classifyFile(file)).toEqual([FileRole.UNKNOWN]);
  });

  test("one file can have multiple roles", () => {
    const file = makeFile({
      path: "src/app/api/auth/route.ts",
      fileName: "route.ts",
      content: `
        import { auth } from "@clerk/nextjs/server";

        export async function POST() {
          return auth();
        }
      `,
    });

    const roles = classifyFile(file);

    expect(roles).toContain(FileRole.API_ROUTE);
    expect(roles).toContain(FileRole.AUTH_CONFIG);
  });
});

describe("classifyFiles", () => {
  test("classifies multiple scanned files", () => {
    const files = [
      makeFile({
        path: "src/app/api/users/route.ts",
        fileName: "route.ts",
        content: "export async function GET() {}",
      }),
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        content: "export default function Page() { return <main />; }",
      }),
    ];

    const classified = classifyFiles(files);

    expect(classified).toHaveLength(2);
    expect(classified[0].roles).toContain(FileRole.API_ROUTE);
    expect(classified[1].roles).toContain(FileRole.PAGE);
  });
});

function makeFile(overrides: Partial<ScannedFile>): ScannedFile {
  const path = overrides.path ?? "src/example.ts";
  const fileName = overrides.fileName ?? path.split("/").at(-1) ?? "example.ts";

  return {
    absolutePath: `/fake/project/${path}`,
    path,
    fileName,
    extension: getExtension(fileName),
    content: overrides.content ?? "",
  };
}

function getExtension(fileName: string): string {
  if (fileName === ".gitignore") {
    return ".gitignore";
  }

  if (fileName === ".env" || fileName.startsWith(".env.")) {
    return fileName;
  }

  const dotIndex = fileName.lastIndexOf(".");

  return dotIndex === -1 ? "" : fileName.slice(dotIndex);
}
