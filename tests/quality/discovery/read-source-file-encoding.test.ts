import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import {
  readSourceFileSafe,
  readSourceFileSyncSafe,
} from "@procli/quality/discovery/read-source-file-safe";

const tempDirs: string[] = [];
const SOURCE = "export const greeting = 'héllo wörld';\n";

async function createDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-encoding-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("readSourceFileSafe encoding handling", () => {
  test("decodes UTF-16LE source with a BOM", async () => {
    const dir = await createDir();
    const buffer = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(SOURCE, "utf16le"),
    ]);
    await writeFile(join(dir, "le.ts"), buffer);

    const result = await readSourceFileSafe({ filePath: "le.ts", rootPath: dir });

    expect(result.status).toBe("read");
    expect(result.isBinary).toBe(false);
    expect(result.source).toBe(SOURCE);
  });

  test("decodes UTF-16BE source with a BOM", async () => {
    const dir = await createDir();
    const body = Buffer.from(SOURCE, "utf16le");
    body.swap16();
    const buffer = Buffer.concat([Buffer.from([0xfe, 0xff]), body]);
    await writeFile(join(dir, "be.ts"), buffer);

    const result = await readSourceFileSafe({ filePath: "be.ts", rootPath: dir });

    expect(result.status).toBe("read");
    expect(result.source).toBe(SOURCE);
  });

  test("strips a UTF-8 BOM", async () => {
    const dir = await createDir();
    const buffer = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(SOURCE, "utf8"),
    ]);
    await writeFile(join(dir, "u8.ts"), buffer);

    const result = readSourceFileSyncSafe({ filePath: "u8.ts", rootPath: dir });

    expect(result.source).toBe(SOURCE);
  });

  test("still skips a real binary file without a text BOM", async () => {
    const dir = await createDir();
    await writeFile(join(dir, "bin.ts"), Buffer.from([0x00, 0x01, 0x02, 0x00, 0x99]));

    const result = await readSourceFileSafe({ filePath: "bin.ts", rootPath: dir });

    expect(result.status).toBe("binary");
  });
});
