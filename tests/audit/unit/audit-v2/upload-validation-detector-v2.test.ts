import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { uploadValidationV2Detector } from "@procli/audit/patterns/upload-validation-detector-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

type Fixture = {
  name: string;
  content: string;
  path?: string;
  roles?: FileRole[];
};

function makeFile(fixture: Fixture): ClassifiedFile {
  const path = fixture.path ?? "src/app/api/upload/route.ts";
  const fileName = path.split("/").pop() ?? "route.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content: fixture.content,
    extension: fileName.includes(".") ? `.${fileName.split(".").pop()}` : ".ts",
    roles: fixture.roles ?? [FileRole.API_ROUTE],
  };
}

function makeApiRoute(content: string): ClassifiedFile {
  return makeFile({
    name: "api route",
    path: "src/app/api/upload/route.ts",
    roles: [FileRole.API_ROUTE],
    content,
  });
}

function route(body: string): string {
  return `
    export async function POST(request: Request) {
      const formData = await request.formData();
      const file = formData.get("file") as File;
      ${body}
    }
  `;
}

function action(body: string): string {
  return `
    "use server";
    export async function uploadAction(formData: FormData) {
      const file = formData.get("file") as File;
      ${body}
    }
  `;
}

function safeRoute(body = "await storage.upload(generateStorageKey(), file);"): string {
  return route(`
    await assertSafeUpload(file);
    const key = generateStorageKey({ prefix: "uploads" });
    ${body}
    return Response.json({ ok: true });
  `);
}

function detectFixture(fixture: Fixture) {
  return uploadValidationV2Detector.detect(makeFile(fixture));
}

const positiveFixtures: Fixture[] = [
  { name: "001 Next.js formData stored with no validation", content: route("await storage.upload(file.name, file); return Response.json({ ok: true });") },
  { name: "002 Server Action FormData stored with no validation", path: "src/app/actions/upload.ts", roles: [FileRole.SERVER_ACTION], content: action("await storage.upload(file.name, file); return { ok: true };") },
  { name: "003 Express multer route stores file with no limits", path: "src/server/upload.ts", roles: [FileRole.SERVICE], content: `app.post("/upload", multer().single("file"), async (req, res) => { await s3.upload({ Key: req.file.originalname, Body: req.file.buffer }); res.json({ ok: true }); });` },
  { name: "004 Fastify multipart route stores file with no limits", path: "src/server/fastify.ts", roles: [FileRole.SERVICE], content: `fastify.post("/upload", async (req, reply) => { const file = await req.file(); await storage.put(file.filename, file.file); return reply.send({ ok: true }); });` },
  { name: "005 Hono upload route stores without validation", path: "src/server/hono.ts", roles: [FileRole.SERVICE], content: `app.post("/upload", async (c) => { const form = await c.req.parseBody({ all: true }); const file = form.file; await storage.upload(file.name, file); return c.json({ ok: true }); }); // multipart` },
  { name: "006 GraphQL Upload stored without validation", path: "src/graphql/upload.ts", roles: [FileRole.SERVICE], content: `const Upload = GraphQLUpload; export const resolver = { Mutation: { upload: async (_: unknown, args: any) => { const { createReadStream, filename } = await args.file; return storage.upload(filename, createReadStream()); } } };` },
  { name: "007 tRPC base64 file upload stored without validation", path: "src/server/trpc.ts", roles: [FileRole.SERVICE], content: `export const upload = publicProcedure.mutation(async ({ input }) => { const bytes = Buffer.from(input.base64, "base64"); return storage.put(input.filename, bytes); });` },
  { name: "008 base64 body file stored without size/type check", content: `export async function POST(request: Request) { const body = await request.json(); const bytes = Buffer.from(body.fileBase64, "base64"); await storage.put(body.filename, bytes); return Response.json({ ok: true }); }` },
  { name: "009 data URL file stored without validation", content: `export async function POST(request: Request) { const body = await request.json(); const bytes = Buffer.from(body.dataUrl.split(",")[1], "base64"); await storage.put(body.filename, bytes); return Response.json({ ok: true }); }` },
  { name: "010 file.type trusted as only validation", content: route(`if (!file.type.startsWith("image/")) return Response.json({ error: "bad" }, { status: 400 }); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "011 Content-Type trusted as only validation", content: route(`if (!request.headers.get("content-type")?.includes("image")) return Response.json({ error: "bad" }, { status: 400 }); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "012 original extension trusted as only validation", content: route(`if (!file.name.endsWith(".png")) return Response.json({ error: "bad" }, { status: 400 }); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "013 denylist blocks exe only", content: route(`if (file.name.endsWith(".exe")) return Response.json({ error: "bad" }, { status: 400 }); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "014 endsWith jpg allows double extension", content: route(`if (!file.name.endsWith(".jpg")) return Response.json({ error: "bad" }, { status: 400 }); await storage.upload("uploads/" + file.name, file); return Response.json({ ok: true });`) },
  { name: "015 extension check before URL decode", content: route(`const ext = path.extname(file.name); if (![".png"].includes(ext)) return Response.json({ error: "bad" }, { status: 400 }); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "016 encoded extension bypass accepted", content: route(`if (file.name.includes("%2e")) await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "017 null-byte-like filename accepted", content: route(`const nullByte = file.name.includes("%00"); await storage.upload(file.name, file); return Response.json({ nullByte });`) },
  { name: "018 path traversal filename used", content: route(`await writeFile("uploads/" + file.name, await file.arrayBuffer()); // ../ traversal`) },
  { name: "019 user filename used as local path", content: route(`await writeFile(path.join("uploads", file.name), await file.arrayBuffer()); return Response.json({ ok: true });`) },
  { name: "020 user filename used as S3 key", content: route(`await s3.upload({ Key: file.name, Body: file }); return Response.json({ ok: true });`) },
  { name: "021 user-provided storageKey used", content: `export async function POST(request: Request) { const body = await request.json(); await storage.put(body.storageKey, Buffer.from(body.base64, "base64")); return Response.json({ ok: true }); }` },
  { name: "022 user-provided bucket used", content: `export async function POST(request: Request) { const body = await request.json(); await supabase.storage.from(body.bucket).upload(body.storageKey, Buffer.from(body.base64, "base64")); return Response.json({ ok: true }); }` },
  { name: "023 public uploads write without controls", content: route(`await writeFile("public/uploads/" + file.name, await file.arrayBuffer()); return Response.json({ ok: true });`) },
  { name: "024 public bucket upload without controls", content: route(`await s3.upload({ Bucket: "publicBucket", ACL: "public-read", Key: file.name, Body: file }); return Response.json({ ok: true });`) },
  { name: "025 creates public URL immediately after upload", content: route(`await storage.upload(file.name, file); const url = getPublicUrl(file.name); return Response.json({ url });`) },
  { name: "026 createSignedUrl for body path without ownership", content: `export async function POST(request: Request) { const formData = await request.formData(); const file = formData.get("file") as File; const body = { path: file.name }; const url = await createSignedUrl(body.path); return Response.json({ url }); }` },
  { name: "027 response Content-Type from uploaded file", content: route(`return new Response(await file.arrayBuffer(), { headers: { "Content-Type": file.type } });`) },
  { name: "028 SVG upload served inline", content: route(`if (file.type === "image/svg+xml") return new Response(await file.text(), { headers: { "Content-Type": file.type, "Content-Disposition": "inline" } });`) },
  { name: "029 HTML upload served inline", content: route(`if (file.name.endsWith(".html")) return new Response(await file.text(), { headers: { "Content-Type": "text/html", "Content-Disposition": "inline" } });`) },
  { name: "030 JS upload stored as executable content", content: route(`await writeFile("public/uploads/app.js", await file.arrayBuffer()); return Response.json({ ok: true });`) },
  { name: "031 image processing before validation", content: route(`const output = await sharp(await file.arrayBuffer()).resize(100).toBuffer(); await storage.put(file.name, output); return Response.json({ ok: true });`) },
  { name: "032 PDF parsing before validation", content: route(`const parsed = await pdfParse(await file.arrayBuffer()); await storage.put(file.name, parsed.text); return Response.json({ ok: true });`) },
  { name: "033 document parsing before validation", content: route(`const parsed = await mammoth.extractRawText({ buffer: await file.arrayBuffer() }); await storage.put(file.name, parsed.value); return Response.json({ ok: true });`) },
  { name: "034 uploaded file sent to provider before validation", content: route(`const result = await openai.files.create({ file, purpose: "assistants" }); return Response.json(result);`) },
  { name: "035 uploaded file emailed before validation", content: route(`await emailClient.send({ to: "team", attachments: [{ filename: file.name, content: await file.arrayBuffer() }] }); return Response.json({ ok: true });`) },
  { name: "036 shell command uses uploaded filename", content: route(`await exec("convert " + file.name + " out.png"); return Response.json({ ok: true });`) },
  { name: "037 archive extracted without traversal checks", content: route(`await unzip(file, "uploads/extracted"); return Response.json({ ok: true });`) },
  { name: "038 archive extracted without max entries", content: route(`await tar.x({ file, cwd: "uploads/extracted" }); return Response.json({ ok: true });`) },
  { name: "039 archive extraction allows symlinks", content: route(`await extract(file, { cwd: "uploads", followSymlinks: true }); return Response.json({ ok: true });`) },
  { name: "040 zip bomb limit missing", content: route(`await decompress(file, "uploads"); // ZIP bomb controls missing`) },
  { name: "041 CSV import without row/schema limits", content: route(`const csv = await file.text(); await importCsvRows(csv); return Response.json({ ok: true });`) },
  { name: "042 reads entire upload before size cap", content: `export async function POST(request: Request) { const bytes = await request.arrayBuffer(); await storage.put("uploads/raw", bytes); if (bytes.byteLength > MAX_FILE_SIZE) return Response.json({ error: "large" }, { status: 400 }); return Response.json({ ok: true }); }` },
  { name: "043 validation helper imported but unused", content: `import { validateUploadFile } from "@/upload/policy"; ${route(`await storage.upload(file.name, file); return Response.json({ ok: true });`)}` },
  { name: "044 validation result computed but ignored", content: route(`const result = validateUploadFile(file); await storage.upload(file.name, file); return Response.json({ ok: true, result });`) },
  { name: "045 validation after storage", content: route(`await storage.upload(file.name, file); await validateUploadFile(file); return Response.json({ ok: true });`) },
  { name: "046 validation after public URL generation", content: route(`await storage.upload(file.name, file); const url = getPublicUrl(file.name); await validateUploadFile(file); return Response.json({ url });`) },
  { name: "047 AV scan imported but unused", content: `import { scanFile } from "@/scan"; ${route(`await storage.upload(file.name, file); return Response.json({ ok: true });`)}` },
  { name: "048 AV scan result ignored", content: route(`const scanResult = await scanFile(file); await storage.upload(file.name, file); return Response.json({ scanResult });`) },
  { name: "049 scan after public availability", content: route(`await storage.upload(file.name, file); const url = getPublicUrl(file.name); await scanFile(file); return Response.json({ url });`) },
  { name: "050 frontend accept attribute only", content: route(`const accept = "image/png"; await storage.upload(file.name, file); return Response.json({ accept });`) },
  { name: "051 frontend file size check only", content: route(`const clientCheckedSize = true; await storage.upload(file.name, file); return Response.json({ clientCheckedSize });`) },
  { name: "052 Zod validates filename only", content: route(`z.object({ filename: z.string() }).parse({ filename: file.name }); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "053 auth only before unsafe upload", content: route(`await requireAuth(); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "054 rate limit only before unsafe upload", content: route(`await checkRateLimit(request); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "055 CSRF and CORS only before unsafe upload", content: route(`await verifyCsrf(request); cors(request); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "056 public unauthenticated upload stores arbitrary file", content: route(`// public upload, no auth\nawait writeFile("public/uploads/" + file.name, await file.arrayBuffer()); return Response.json({ ok: true });`) },
  { name: "057 object storage callback trusts client metadata", content: `export async function POST(request: Request) { const body = await request.json(); await completeUpload({ key: body.storageKey, contentType: body.contentType, size: body.size }); return Response.json({ ok: true }); }` },
  { name: "058 remote file URL import without controls", content: `export async function POST(request: Request) { const body = await request.json(); const res = await fetch(body.fileUrl); await storage.put(body.filename, await res.arrayBuffer()); return Response.json({ ok: true }); }` },
  { name: "059 private artifact without tenant key", content: route(`await storage.upload("private/artifact.bin", file); return Response.json({ ok: true });`) },
  { name: "060 signed URL returned before validation", content: route(`await storage.upload(file.name, file); const url = await createSignedUrl(file.name); await assertSafeUpload(file); return Response.json({ url });`) },
];

const negativeFixtures: Fixture[] = [
  { name: "061 middleware size and count limits before handler", path: "src/server/multer.ts", roles: [FileRole.SERVICE], content: `const upload = multer({ limits: { fileSize: MAX_FILE_SIZE, files: 1 }, fileFilter: allowSafeImages }); app.post("/upload", upload.single("file"), async (req, res) => { await assertSafeUpload(req.file); await storage.upload(generateStorageKey(), req.file.buffer); res.json({ ok: true }); });` },
  { name: "062 extension allowlist after normalization", content: safeRoute(`const name = normalizeFilename(decodeURIComponent(file.name)); const ext = path.extname(name); if (!allowedExtensions.includes(ext)) return Response.json({ error: "bad" }, { status: 400 }); await storage.upload(generateStorageKey(), file);`) },
  { name: "063 MIME plus signature validation", content: route(`if (!allowedTypes.includes(file.type)) return Response.json({ error: "bad" }, { status: 400 }); const detected = await fileTypeFromBuffer(await file.arrayBuffer()); if (!allowedTypes.includes(detected.mime)) return Response.json({ error: "bad" }, { status: 400 }); if (file.size > MAX_FILE_SIZE) return Response.json({ error: "large" }, { status: 400 }); await storage.upload(generateStorageKey(), file);`) },
  { name: "064 generated UUID filename with validation", content: safeRoute() },
  { name: "065 original filename metadata only", content: safeRoute(`await db.upload.create({ data: { originalName: file.name, key } }); await storage.upload(key, file);`) },
  { name: "066 private bucket server-generated key", content: safeRoute(`await storage.upload({ bucket: "private", key, body: file, public: false });`) },
  { name: "067 download handler ownership check", content: `export async function GET(request: Request) { await requireFileAccess(request); const key = await loadFileForUser(request); return createSignedUrl(key); }` },
  { name: "068 public image upload safe types and magic", content: route(`if (file.size > MAX_FILE_SIZE) return Response.json({ error: "large" }, { status: 400 }); if (!allowedTypes.includes(file.type)) return Response.json({ error: "bad" }, { status: 400 }); await assertFileSignature(file); await storage.upload(generateStorageKey(), file);`) },
  { name: "069 SVG blocked or sanitized safely", content: safeRoute(`if (file.type === "image/svg+xml") return Response.json({ error: "blocked" }, { status: 400 }); await storage.upload(key, file);`) },
  { name: "070 attachment and nosniff for risky downloads", content: `export async function GET(request: Request) { await requireFileAccess(request); const key = validateStorageKey(request); return new Response(await storage.get(key), { headers: { "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff" } }); }` },
  { name: "071 AV scan enforced before public access", content: route(`await assertSafeUpload(file); const scanResult = await scanFile(file); if (!scanResult.clean) return Response.json({ error: "blocked" }, { status: 400 }); await storage.upload(generateStorageKey(), file);`) },
  { name: "072 CDR sandbox enforced for documents", content: safeRoute(`await enforceUploadPolicy(file); const clean = await cdrSandbox(file); await storage.upload(generateStorageKey(), clean);`) },
  { name: "073 safe archive extraction", content: route(`if (file.size > MAX_FILE_SIZE) return Response.json({ error: "large" }, { status: 400 }); if (!allowedTypes.includes(file.type)) return Response.json({ error: "bad" }, { status: 400 }); await safeExtractArchive(file, { preventTraversal: true, rejectSymlink: true, maxEntries, maxTotalSize });`) },
  { name: "074 safe CSV import", content: route(`if (file.size > MAX_CSV_BYTES) return Response.json({ error: "large" }, { status: 400 }); const csv = await file.text(); await importCsvRows(csv, { maxRows, maxColumns, csvSchema });`) },
  { name: "075 safe remote URL import", content: `export async function POST(request: Request) { const body = await request.json(); await validateRemoteUrl(body.fileUrl, { ssrf: true, timeout: 5000, maxBytes: MAX_FILE_SIZE, allowedTypes }); const res = await fetch(body.fileUrl); await storage.put(generateStorageKey(), await res.arrayBuffer()); return Response.json({ ok: true }); }` },
  { name: "076 signed URL after ownership and key validation", content: `export async function POST(request: Request) { const body = await request.json(); await requireFileAccess(body.fileId); const safeStorageKey = assertSafeStorageKey(body.storageKey); const url = await createSignedUrl(safeStorageKey); return Response.json({ url }); }` },
  { name: "077 private storage after validation", content: safeRoute(`await s3.upload({ Bucket: "private", ACL: "private", Key: key, Body: file });`) },
  { name: "078 auth plus file controls", content: safeRoute(`await requireAuth(); await storage.upload(key, file);`) },
  { name: "079 server action auth and file validation", path: "src/app/actions/upload.ts", roles: [FileRole.SERVER_ACTION], content: `"use server"; export async function uploadAction(formData: FormData) { await requireAuth(); const file = formData.get("file") as File; await assertSafeUpload(file); await storage.upload(generateStorageKey(), file); }` },
  { name: "080 GraphQL Upload validated", path: "src/graphql/upload.ts", roles: [FileRole.SERVICE], content: `const Upload = GraphQLUpload; export const resolver = { Mutation: { upload: async (_: unknown, args: any) => { const file = await args.file; await assertSafeUpload(file); return storage.upload(generateStorageKey(), file.createReadStream()); } } };` },
  { name: "081 tRPC base64 size/type validation", path: "src/server/trpc.ts", roles: [FileRole.SERVICE], content: `export const upload = protectedProcedure.mutation(async ({ input }) => { await assertSafeUpload(input.file); return storage.put(generateStorageKey(), Buffer.from(input.base64, "base64")); });` },
  { name: "082 image parser after validation", content: safeRoute(`const output = await sharp(await file.arrayBuffer()).resize(100).toBuffer(); await storage.put(key, output);`) },
  { name: "083 document parser after validation", content: safeRoute(`const parsed = await pdfParse(await file.arrayBuffer()); await storage.put(key, parsed.text);`) },
  { name: "084 file emailed only after validation", content: safeRoute(`await emailClient.send({ attachments: [{ filename: key, content: await file.arrayBuffer() }] });`) },
  { name: "085 only validates form fields", content: `export async function POST(request: Request) { const formData = await request.formData(); const name = formData.get("name"); return Response.json({ name }); }` },
  { name: "086 server-generated file write only", content: `export async function POST() { const file = await renderPdf(); await writeFile("reports/generated.pdf", file); return Response.json({ ok: true }); }` },
  { name: "087 static file read only", content: `export async function GET() { return new Response(await readFile("public/logo.png")); }` },
  { name: "088 docs unsafe example excluded", path: "docs/upload.md", roles: [FileRole.SERVICE], content: route(`await storage.upload(file.name, file);`) },
  { name: "089 tests upload fixture excluded", path: "tests/fixtures/upload.test.ts", roles: [FileRole.API_ROUTE], content: route(`await storage.upload(file.name, file);`) },
  { name: "090 generated upload app excluded", path: "generated/upload-app/route.ts", roles: [FileRole.API_ROUTE], content: route(`await storage.upload(file.name, file);`) },
  { name: "091 safe multer config only", path: "src/lib/upload/multer.ts", roles: [FileRole.SERVICE], content: `export const upload = multer({ limits: { fileSize: MAX_FILE_SIZE, files: 1 }, fileFilter: allowSafeImages });` },
  { name: "092 safe helper implementation only", path: "src/lib/upload/policy.ts", roles: [FileRole.SERVICE], content: `export async function assertSafeUpload(file: File) { if (file.size > MAX_FILE_SIZE) throw new Error("large"); await assertFileSignature(file); }` },
  { name: "093 public static assets generated by build", path: "src/build/assets.ts", roles: [FileRole.SERVICE], content: `export async function buildAssets() { const generatedByServer = true; await writeFile("public/uploads/logo.png", await renderImage()); return generatedByServer; }` },
  { name: "094 signed URL for server-side key", content: `export async function POST() { const safeStorageKey = serverGeneratedKey(); await requireFileAccess(safeStorageKey); return Response.json({ url: await createSignedUrl(safeStorageKey) }); }` },
  { name: "095 storage key from trusted context", content: safeRoute(`const key = generateStorageKey({ userId: session.user.id, projectId: project.id }); await storage.upload(key, file);`) },
  { name: "096 rejects unsupported type before sink", content: safeRoute(`if (!allowedTypes.includes(file.type)) return Response.json({ error: "bad" }, { status: 400 }); await assertFileSignature(file); await storage.upload(key, file);`) },
  { name: "097 rejects oversized before buffer read", content: safeRoute(`if (file.size > MAX_FILE_SIZE) return Response.json({ error: "large" }, { status: 400 }); await storage.upload(key, file);`) },
  { name: "098 file-type magic before storage", content: safeRoute(`const detected = await fileTypeFromBuffer(await file.arrayBuffer()); if (!allowedTypes.includes(detected.mime)) return Response.json({ error: "bad" }, { status: 400 }); await storage.upload(key, file);`) },
  { name: "099 database import after validation", content: safeRoute(`const text = await file.text(); await db.upload.create({ data: { key, size: file.size, parsed: text.length } });`) },
  { name: "100 local dev fixture excluded", path: "dev-fixtures/upload/route.ts", roles: [FileRole.API_ROUTE], content: route(`await storage.upload(file.name, file);`) },
];

const manualReviewFixtures: Fixture[] = [
  { name: "101 upload helper unresolved", content: route(`await maybeValidateUpload(file); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "102 bucket public/private status unclear", content: route(`await maybePrivateBucket(file); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "103 AV helper unavailable", content: route(`await maybeScanFile(file); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "104 file-type validator unresolved", content: route(`await externalUploadValidator(file); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "105 internal reachability unclear", path: "src/internal/upload.ts", roles: [FileRole.SERVICE], content: `export async function internalUpload(request: Request) { const formData = await request.formData(); const file = formData.get("file") as File; await internalUploadOnly(file); await storage.upload(file.name, file); }` },
  { name: "106 partial SSRF controls unclear", content: `export async function POST(request: Request) { const body = await request.json(); await remoteUploadPolicy(body.fileUrl); const res = await fetch(body.fileUrl); await storage.put(body.filename, await res.arrayBuffer()); return Response.json({ ok: true }); }` },
  { name: "107 archive options unresolved", content: route(`await unknownUploadPolicy(file); await extract(file, uploadRoot); return Response.json({ ok: true });`) },
  { name: "108 signed URL helper unresolved", content: route(`await maybeCheckOwnership(file); const url = await createSignedUrl(file.name); return Response.json({ url });`) },
  { name: "109 CDN storage policy unavailable", content: route(`await storagePolicyUnknown(file); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
  { name: "110 framework upload middleware limits unclear", path: "src/server/framework.ts", roles: [FileRole.SERVICE], content: `app.post("/upload", frameworkUploadLimits(), async (req, res) => { await storage.upload(req.file.originalname, req.file.buffer); res.json({ ok: true }); });` },
  { name: "111 SVG sanitizer unresolved", content: route(`await maybeSanitizeSvg(file); return new Response(await file.text(), { headers: { "Content-Type": file.type } });`) },
  { name: "112 parser validates internally unavailable", content: route(`await parserValidatesInternally(file); const text = await parsePdf(await file.arrayBuffer()); return Response.json({ text });`) },
  { name: "113 completion callback trust model unclear", content: `export async function POST(request: Request) { const body = await request.json(); await unknownUploadPolicy(body); await completeUpload({ key: body.storageKey, size: body.size, contentType: body.contentType }); return Response.json({ ok: true }); }` },
  { name: "114 signed direct upload constraints unclear", content: route(`await signedDirectUploadPolicy(file); const url = await createSignedUrl(file.name); return Response.json({ url });`) },
  { name: "115 auth present but tenant boundary unclear", content: route(`await requireAuth(); await maybeCheckOwnership(file); await storage.upload(file.name, file); return Response.json({ ok: true });`) },
];

describe("P11-V2 Upload Validation Detector Pack 020", () => {
  it("has the expected Pack 020 fixture counts", () => {
    expect(positiveFixtures).toHaveLength(60);
    expect(negativeFixtures).toHaveLength(40);
    expect(manualReviewFixtures).toHaveLength(15);
  });

  it.each(positiveFixtures)("reports Pack 020 positive fixture $name", (fixture) => {
    const findings = detectFixture(fixture);

    expect(findings.length, fixture.name).toBeGreaterThan(0);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P11-V2",
    });
    expect(findings[0]?.confidence, fixture.name).not.toBe("low");
    expect(findings[0]?.evidence).toContain(
      "ruleId: SEC-FILE-UPLOAD-VALIDATION-001",
    );
    expect(findings[0]?.evidence).toContain("uploadSource:");
    expect(findings[0]?.evidence).toContain("sink:");
    expect(findings[0]?.evidence).toContain("missingControl:");
    expect(findings[0]?.evidence).toContain("recommendation:");
  });

  it.each(negativeFixtures)("does not report Pack 020 negative fixture $name", (fixture) => {
    expect(detectFixture(fixture), fixture.name).toEqual([]);
  });

  it.each(manualReviewFixtures)(
    "downgrades Pack 020 manual-review fixture $name",
    (fixture) => {
      const findings = detectFixture(fixture);

      expect(findings.length, fixture.name).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        status: "found",
        patternId: "P11-V2",
        severity: "info",
        confidence: "low",
      });
    },
  );

  it("does not include raw uploaded file contents in evidence", () => {
    const findings = detectFixture({
      name: "raw payload redaction",
      content: route(`
        const rawUploadedContent = "PACK020_RAW_UPLOAD_CONTENT_SHOULD_NOT_APPEAR";
        await storage.upload(file.name, file);
        return Response.json({ ok: true, rawUploadedContent });
      `),
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).not.toContain(
      "PACK020_RAW_UPLOAD_CONTENT_SHOULD_NOT_APPEAR",
    );
  });

  it("does not flag a generic multipart request adapter with downstream schema validation", () => {
    const file = makeApiRoute(`
      // Source: documenso/documenso
      // Commit: db031e2865fe0ef474f1b2df72b34f6518a76d40
      // Minimized from OpenAPI/tRPC multipart adapter false positive.
      const CONTENT_TYPE_MULTIPART = "multipart/form-data";

      const getMultipartBody = async (req: Request) => {
        const formData = await req.formData();
        const data: Record<string, unknown> = {};

        for (const [key, value] of formData.entries()) {
          data[key] = value;
        }

        return data;
      };

      export const createOpenApiFetchHandler = async (req: Request) => {
        if (req.headers.get("content-type")?.includes(CONTENT_TYPE_MULTIPART)) {
          return createOpenApiNodeHttpHandler({
            body: await getMultipartBody(req),
          });
        }

        return createOpenApiNodeHttpHandler({ body: await req.json() });
      };
    `);

    expect(uploadValidationV2Detector.detect(file)).toEqual([]);
  });

  it("registers P11 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P11-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P11-V2");
  });
});
