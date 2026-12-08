import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";

const PATTERN_ID = "P11-V2";
const RULE_ID = "SEC-FILE-UPLOAD-VALIDATION-001";

type UploadSeverity = NonNullable<AuditV2DetectionResult["severity"]>;
type UploadConfidence = NonNullable<AuditV2DetectionResult["confidence"]>;

type PatternMatch = {
  index: number;
  line: number;
  text: string;
  label: string;
};

type SinkKind =
  | "storage"
  | "public_storage"
  | "signed_url"
  | "content_type"
  | "parser"
  | "archive"
  | "csv"
  | "provider"
  | "email"
  | "shell"
  | "remote_import"
  | "completion_callback";

type SinkMatch = PatternMatch & {
  kind: SinkKind;
};

type ControlEvidence = {
  size: boolean;
  count: boolean;
  type: boolean;
  extension: boolean;
  signature: boolean;
  safeName: boolean;
  privateStorage: boolean;
  ownership: boolean;
  archiveSafety: boolean;
  remoteSafety: boolean;
  csvSafety: boolean;
  avEnforced: boolean;
  strongHelper: boolean;
};

const SAFE_FILE_PATH_RE =
  /(?:^|\/)(?:docs?|documentation|tests?|__tests__|fixtures?|examples?|mocks?|generated|__generated__|migrations?|seeds?|dev-fixtures|local-fixtures)(?:\/|$)|(?:^|\/)README(?:\.[a-z0-9]+)?$|\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$/i;

const UPLOAD_SOURCE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  {
    re: /\b(?:req|request)\.formData\s*\(\s*\)|\bformData\s*=\s*await\s+(?:req|request)\.formData\s*\(\s*\)|\b[A-Za-z_$][\w$]*\.get\s*\(\s*["'][^"']*(?:file|upload|avatar|attachment|document|image|photo|csv|archive)[^"']*["']\s*\)/i,
    label: "FormData file field",
  },
  {
    re: /\b(?:req|request)\.(?:file|files)\b|\bmulter\s*\(|\bformidable\s*\(|\bbusboy\b|\bmultiparty\b|\bfileUpload\s*\(|\bmultipart\b|\bfastifyMultipart\b|\bawait\s+req\.file\s*\(/i,
    label: "multipart upload",
  },
  {
    re: /\b(?:GraphQLUpload|Upload\s*scalar|createReadStream\s*\(|args\.(?:file|upload)|variables\.(?:file|upload))\b/i,
    label: "GraphQL Upload",
  },
  {
    re: /\binput\.(?:file|blob|base64|fileBase64|dataUrl|fileUrl|remoteUrl|filename|contentType|storageKey|bucket)\b|\bbody\.(?:file|blob|base64|fileBase64|dataUrl|fileUrl|remoteUrl|filename|contentType|storageKey|bucket)\b|\breq\.body\.(?:file|blob|base64|fileBase64|dataUrl|fileUrl|remoteUrl|filename|contentType|storageKey|bucket)\b/i,
    label: "body/query upload payload",
  },
  {
    re: /\b(?:req|request)\.(?:arrayBuffer|blob)\s*\(\s*\)|\b(?:req|request)\.body\b|\bReadableStream\b/i,
    label: "request upload stream",
  },
  {
    re: /\b(?:fileUrl|remoteUrl|importUrl|sourceUrl)\b|\bfetch\s*\(\s*(?:body|input|req\.body|payload|params)\.[A-Za-z_$][\w$]*\s*\)/i,
    label: "remote file URL",
  },
  {
    re: /\b(?:storageKey|objectKey|bucket|contentType|size)\s*:\s*(?:body|input|req\.body|payload)\.[A-Za-z_$][\w$]*|\b(?:body|input|payload)\.(?:storageKey|objectKey|bucket|contentType|size)\b/i,
    label: "object storage callback fields",
  },
];

const SINK_PATTERNS: Array<{ re: RegExp; label: string; kind: SinkKind }> = [
  {
    re: /\b(?:writeFile|writeFileSync|createWriteStream|rename|copyFile|move|mv)\s*\(|\b(?:fs|promises)\.(?:writeFile|createWriteStream|rename|copyFile)\s*\(/i,
    label: "local filesystem write",
    kind: "storage",
  },
  {
    re: /\b(?:storage|bucket|blob|s3|r2|gcs|azure|supabase)[A-Za-z0-9_$.\s()[\]"',:-]{0,220}(?:put|upload|save|send)\s*\(|\bPutObjectCommand\s*\(|\buploadBytes\s*\(|\bfrom\s*\([^)]*\)\s*\.\s*upload\s*\(/i,
    label: "object storage upload",
    kind: "storage",
  },
  {
    re: /\b(?:public\/uploads?|public[\\/]+uploads?|static[\\/]+uploads?|www[\\/]+uploads?|publicBucket|public\s*:\s*true|acl\s*:\s*["']public-read["']|getPublicUrl\s*\(|publicUrl)\b/i,
    label: "public upload storage or URL",
    kind: "public_storage",
  },
  {
    re: /\b(?:createSignedUrl|getSignedUrl|getSignedUploadUrl|signedUrl)\s*\(/i,
    label: "signed URL for uploaded object",
    kind: "signed_url",
  },
  {
    re: /\b(?:Content-Type|contentType)\b[\s\S]{0,120}\b(?:file|upload|body|input|payload)\.(?:type|mimetype|contentType)\b|\bheaders\s*:\s*\{[\s\S]{0,160}(?:file|upload|body|input|payload)\.(?:type|mimetype|contentType)/i,
    label: "response Content-Type from uploaded file",
    kind: "content_type",
  },
  {
    re: /\bnew\s+Response\s*\(\s*await\s+(?:file|upload)\.text\s*\(\s*\)[\s\S]{0,260}(?:text\/html|image\/svg\+xml|application\/javascript|Content-Disposition["']?\s*:\s*["']inline)/i,
    label: "inline active uploaded content response",
    kind: "content_type",
  },
  {
    re: /\b(?:sharp|jimp|imagemagick|gm|pdfParse|parsePdf|mammoth|xlsx\.read|readFileFromUpload|parseDocument|parseImage|processImage|processDocument)\s*\(/i,
    label: "file parser or processor",
    kind: "parser",
  },
  {
    re: /\b(?:unzip|untar|extract|extractAllTo|decompress|admZip|tar\.x|yauzl|JSZip)\b/i,
    label: "archive extraction",
    kind: "archive",
  },
  {
    re: /\b(?:csvParse|parseCsv|importCsv|importCsvRows|Papa\.parse|fastCsv|csvtojson)\s*\(/i,
    label: "CSV import",
    kind: "csv",
  },
  {
    re: /\b(?:openai|anthropic|groq|ocr|textract|vision|documentAi|llm|provider)\.[A-Za-z0-9_$.\s]*(?:create|parse|analyze|send|process|recognize)\s*\(/i,
    label: "downstream file provider",
    kind: "provider",
  },
  {
    re: /\b(?:sendMail|mailgun|resend|ses|emailClient)\.[A-Za-z0-9_$.\s]*(?:send|sendEmail|messages\.create)\s*\(|\battachments\s*:/i,
    label: "email attachment forwarding",
    kind: "email",
  },
  {
    re: /\b(?:exec|execFile|spawn|spawnSync)\s*\(/i,
    label: "shell command using uploaded file",
    kind: "shell",
  },
  {
    re: /\bfetch\s*\(\s*(?:body|input|req\.body|payload|params)\.[A-Za-z_$][\w$]*\s*\)[\s\S]{0,260}\b(?:storage|bucket|s3|r2|supabase|writeFile|parse|sharp|pdfParse|openai|ocr)\b/i,
    label: "remote URL import",
    kind: "remote_import",
  },
  {
    re: /\b(?:completeUpload|uploadComplete|presignedUploadComplete|directUploadComplete|callback)\b[\s\S]{0,260}\b(?:contentType|storageKey|objectKey|bucket|size)\b/i,
    label: "object storage completion callback",
    kind: "completion_callback",
  },
];

function normalizePath(input: string): string {
  return input.replace(/\\/g, "/");
}

function stripComments(content: string): string {
  return content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function lineForIndex(content: string, index: number): number {
  return content.slice(0, Math.max(index, 0)).split(/\r?\n/).length;
}

function findPattern(
  content: string,
  pattern: RegExp,
  label: string,
): PatternMatch | null {
  const match = pattern.exec(content);

  if (!match || match.index < 0) return null;

  return {
    index: match.index,
    line: lineForIndex(content, match.index),
    text: match[0],
    label,
  };
}

function findEarliestSource(content: string): PatternMatch | null {
  let best: PatternMatch | null = null;

  for (const pattern of UPLOAD_SOURCE_PATTERNS) {
    const match = findPattern(content, pattern.re, pattern.label);
    if (!match) continue;
    if (!best || match.index < best.index) best = match;
  }

  return best;
}

function findEarliestSink(content: string): SinkMatch | null {
  let best: SinkMatch | null = null;

  for (const pattern of SINK_PATTERNS) {
    const match = findPattern(content, pattern.re, pattern.label);
    if (!match) continue;

    const sink = { ...match, kind: pattern.kind };
    if (!best || sink.index < best.index) best = sink;
  }

  return best;
}

function isSafeFile(file: ClassifiedFile): boolean {
  return SAFE_FILE_PATH_RE.test(normalizePath(file.path || file.fileName));
}

function isRelevantRole(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.SERVICE)
  );
}

function hasInternalGeneratedFileOnly(content: string): boolean {
  return (
    /\bcreateDownloadableExport\s*\(/i.test(content) ||
    /\bgeneratedByServer\s*:\s*true\b/i.test(content) ||
    /\bconst\s+(?:file|buffer|blob)\s*=\s*await\s+render(?:Pdf|Image|Report)\s*\(/i.test(content)
  );
}

function controlsBefore(content: string, sinkIndex: number): ControlEvidence {
  const before = stripComments(content.slice(0, Math.max(0, sinkIndex)));

  const size =
    /\b(?:MAX_FILE_SIZE|MAX_UPLOAD_SIZE|MAX_BYTES|MAX_BODY_SIZE|maxFileSize|maxUploadSize|maxSize|sizeLimit|fileSize\s*:|limits\s*:\s*\{[\s\S]{0,160}fileSize|contentLength|content-length|byteLength)\b/i.test(
      before,
    ) || /\b(?:file|upload|blob|buffer|bytes|body)\.(?:size|byteLength|length)\s*(?:<=|<|>|>=)\s*[\w\d]/i.test(before);

  const count =
    /\b(?:maxFiles|maxFileCount|fileCount|limits\s*:\s*\{[\s\S]{0,160}(?:files|parts)\s*:|MAX_FILES|MAX_UPLOAD_FILES)\b/i.test(
      before,
    );

  const type =
    /\b(?:allowedTypes|ALLOWED_TYPES|allowedMimeTypes|ALLOWED_MIME_TYPES|mimeTypes|MIME_TYPES|contentTypes)\b[\s\S]{0,220}\b(?:file|upload|input|body)\.(?:type|mimetype|contentType)\b/i.test(
      before,
    ) ||
    /\b(?:file|upload|input|body)\.(?:type|mimetype|contentType)\b[\s\S]{0,120}\b(?:includes|has|startsWith|===|!==)\b/i.test(
      before,
    );

  const extension =
    /\b(?:decodeURIComponent|normalizeFilename|sanitizeFilename|path\.basename|basename|path\.extname|extname)\s*\(/i.test(
      before,
    ) &&
    /\b(?:allowedExtensions|ALLOWED_EXTENSIONS|safeExtensions|extAllowlist|extensionAllowlist)\b|\.(?:includes|has)\s*\(\s*(?:ext|extension|normalizedExt)/i.test(
      before,
    );

  const signature =
    /\b(?:fileTypeFromBuffer|fileTypeFromStream|magicBytes|magicNumber|validateMagic|validateSignature|assertFileSignature|detectFileType|sniffMime|readMagicBytes)\s*\(/i.test(
      before,
    );

  const safeName =
    /\b(?:crypto\.randomUUID|randomUUID|nanoid|uuidv4|generate(?:Safe)?(?:FileName|StorageKey|ObjectKey|UploadKey)|create(?:Safe)?(?:FileName|StorageKey|ObjectKey|UploadKey)|serverGeneratedKey|safeStorageKey|safeFileName|assertSafeStorageKey)\s*\(/i.test(
      before,
    ) ||
    /\b(?:key|filename|fileName|storageKey)\s*:\s*(?:safeStorageKey|serverKey|generatedKey|trustedKey)\b/i.test(
      before,
    );

  const privateStorage =
    /\b(?:privateBucket|bucket\s*:\s*["']private|from\s*\(\s*["']private|acl\s*:\s*["']private|visibility\s*:\s*["']private|public\s*:\s*false|outsideWebroot|storageOutsideWebroot|private\s*:\s*true)\b/i.test(
      before,
    );

  const ownership =
    /\b(?:requireAuth|requireUser|requireSession|requireOwnership|requireObjectAccess|requireFileAccess|assertFileOwnership|validateStorageKey|assertSafeStorageKey|requireProjectAccess|requireOrgAccess|verifyShareToken|canAccessFile|loadFileForUser)\s*\(/i.test(
      before,
    );

  const archiveSafety =
    /\b(?:safeExtractArchive|preventTraversal|validateArchiveEntry|stripPathTraversal|noSymlinks|rejectSymlink|maxEntries|maxArchiveEntries|maxTotalSize|maxUncompressed|decompressionBomb|zipBomb)\b/i.test(
      before,
    ) &&
    /\b(?:maxEntries|maxArchiveEntries|maxTotalSize|maxUncompressed|noSymlinks|rejectSymlink|preventTraversal|safeExtractArchive)\b/i.test(
      before,
    );

  const remoteSafety =
    /\b(?:validateRemoteUrl|assertSafeRemoteUrl|ssrf|SSRF|blockPrivateIp|denyPrivateIp|allowHttpHosts|urlAllowlist|timeout|maxBytes|maxRemoteSize|contentLength|fileTypeFromBuffer|validateSignature)\b/i.test(
      before,
    ) &&
    /\b(?:maxBytes|maxRemoteSize|timeout|contentLength|fileTypeFromBuffer|validateSignature|allowedTypes)\b/i.test(
      before,
    );

  const csvSafety =
    /\b(?:maxRows|maxCsvRows|maxColumns|maxCsvColumns|csvSchema|validateCsvSchema|rowLimit|columnLimit|MAX_CSV_ROWS|MAX_CSV_BYTES)\b/i.test(
      before,
    );

  const avEnforced =
    /\b(?:assertClean|enforceVirusScan|scanResult\.clean|malwareScanResult\.clean|if\s*\(\s*!.*scan.*clean|await\s+(?:virusScan|malwareScan|avScan|scanFile)\s*\()/i.test(
      before,
    ) && !/\b(?:virusScan|malwareScan|avScan|scanFile)\s*\([^)]*\)\s*;[\s\S]{0,120}\b(?:storage|public|signedUrl|upload)\b/i.test(before);

  const strongHelper =
    /\b(?:assertSafeUpload|ensureSafeUpload|safeUploadPolicy|validateAndStoreUpload|secureUpload|validateUploadFileOrThrow|enforceUploadPolicy)\s*\(/i.test(
      before,
    ) ||
    /\bawait\s+validateUploadFile\s*\(/i.test(before) ||
    /\bif\s*\(\s*!?(?:await\s+)?validateUploadFile\s*\(/i.test(before);

  return {
    size,
    count,
    type,
    extension,
    signature,
    safeName,
    privateStorage,
    ownership,
    archiveSafety,
    remoteSafety,
    csvSafety,
    avEnforced,
    strongHelper,
  };
}

function hasOriginalNamePathRisk(content: string, sinkIndex: number): boolean {
  const window = stripComments(content.slice(0, Math.min(content.length, sinkIndex + 420)));

  return /\b(?:file|upload|req\.file|request\.file)\.(?:name|originalname|filename|path)\b/i.test(window);
}

function hasUserControlledKeyRisk(content: string, sinkIndex: number): boolean {
  const window = stripComments(content.slice(0, Math.min(content.length, sinkIndex + 520)));

  return /\b(?:body|input|payload|req\.body|params|searchParams)\.(?:storageKey|objectKey|bucket|path|fileName|filename|contentType|size)\b/i.test(
    window,
  );
}

function hasTraversalOrActiveContentRisk(content: string): boolean {
  return /(?:\.\.\/|\.\.\\|path traversal|%2e%2e|nullByte|null-byte|\.jpg\.php|\.php\b|\.html\b|\.svg\b|\.js\b|image\/svg|text\/html|application\/javascript|inline)/i.test(
    stripComments(content),
  );
}

function hasPublicUploadRisk(content: string): boolean {
  return /\b(?:public\/uploads?|public[\\/]+uploads?|static[\\/]+uploads?|www[\\/]+uploads?|publicBucket|public-read|getPublicUrl|publicUrl|public\s*:\s*true)\b/i.test(
    stripComments(content),
  );
}

function hasUnauthenticatedPublicUpload(content: string): boolean {
  const clean = stripComments(content);

  return (
    /\b(?:public upload|unauthenticated|noAuth|anonymousUpload|publicProcedure)\b/i.test(clean) ||
    (!/\b(?:requireAuth|requireUser|getServerSession|auth\s*\(|protectedProcedure|verifyApiKey|requirePermission)\s*\(/i.test(clean) &&
      hasPublicUploadRisk(clean))
  );
}

function hasValidationAfterSink(content: string, sinkIndex: number): boolean {
  const after = stripComments(content.slice(sinkIndex));

  return /\b(?:validateUploadFile|assertSafeUpload|fileTypeFromBuffer|virusScan|malwareScan|allowedTypes|MAX_FILE_SIZE|file\.size|file\.type)\b/i.test(
    after,
  );
}

function hasIgnoredValidation(content: string, sinkIndex: number): boolean {
  const before = stripComments(content.slice(0, Math.max(0, sinkIndex)));

  return (
    /\bconst\s+(?:validation|result|scanResult|isValid)\s*=\s*(?:await\s+)?(?:validateUploadFile|scanFile|virusScan|malwareScan|fileTypeFromBuffer)\s*\(/i.test(
      before,
    ) &&
    !/\bif\s*\(\s*!?(?:validation|result|scanResult|isValid)(?:\.ok|\.valid|\.clean)?\b/i.test(before)
  );
}

function hasUnresolvedProtection(content: string): boolean {
  return /\b(?:maybeValidateUpload|customUploadGuard|sharedUploadPolicy|unknownUploadPolicy|externalUploadValidator|remoteUploadPolicy|maybeScanFile|maybeSanitizeSvg|maybeCheckOwnership|maybePrivateBucket|frameworkUploadLimits|signedDirectUploadPolicy|internalUploadOnly|storagePolicyUnknown|parserValidatesInternally)\s*\(/i.test(
    stripComments(content),
  );
}

function isFileValidatedEnough(
  controls: ControlEvidence,
  sink: SinkMatch,
  content: string,
): boolean {
  if (controls.strongHelper) return true;

  if (sink.kind === "archive") {
    return controls.size && controls.type && controls.archiveSafety;
  }

  if (sink.kind === "remote_import") {
    return controls.remoteSafety;
  }

  if (sink.kind === "csv") {
    return controls.size && controls.csvSafety;
  }

  if (sink.kind === "signed_url") {
    return controls.ownership && controls.safeName;
  }

  if (sink.kind === "completion_callback") {
    return controls.ownership && controls.size && (controls.type || controls.signature) && controls.safeName;
  }

  if (sink.kind === "content_type") {
    return controls.type && controls.signature;
  }

  if (sink.kind === "public_storage") {
    return controls.size && controls.type && (controls.signature || controls.extension) && controls.safeName;
  }

  const basicValidation = controls.size && (controls.signature || controls.type || controls.extension);

  if (!basicValidation) return false;

  if (hasOriginalNamePathRisk(content, sink.index) || hasUserControlledKeyRisk(content, sink.index)) {
    return controls.safeName;
  }

  return true;
}

function missingControlFor(
  controls: ControlEvidence,
  sink: SinkMatch,
  content: string,
): string {
  if (sink.kind === "archive" && !controls.archiveSafety) {
    return "archive traversal, symlink, entry count, total size, and decompression-bomb controls before extraction";
  }

  if (sink.kind === "remote_import" && !controls.remoteSafety) {
    return "SSRF controls, timeout, max size, content-type/signature validation, and safe storage before remote URL import";
  }

  if (sink.kind === "signed_url" && !controls.ownership) {
    return "ownership/access check and safe object-key validation before signed URL creation";
  }

  if (sink.kind === "csv" && !controls.csvSafety) {
    return "CSV size, row, column, and schema limits before import";
  }

  if (hasIgnoredValidation(content, sink.index)) {
    return "validation or malware-scan result is computed but not enforced before the file sink";
  }

  if (hasValidationAfterSink(content, sink.index)) {
    return "file validation runs after storage, public URL generation, parsing, or forwarding";
  }

  const missing: string[] = [];

  if (!controls.size) missing.push("server-side size limit");
  if (!controls.type && !controls.signature && !controls.extension) {
    missing.push("type, extension, or signature validation");
  } else if (controls.type && !controls.signature && /file\.type|content-type|mimetype/i.test(content)) {
    missing.push("file signature validation instead of MIME-only trust");
  } else if (controls.extension && !controls.signature && !controls.type) {
    missing.push("MIME/signature validation instead of extension-only trust");
  }

  if (hasOriginalNamePathRisk(content, sink.index) && !controls.safeName) {
    missing.push("server-generated filename/storage key");
  }

  if (hasUserControlledKeyRisk(content, sink.index) && !controls.safeName) {
    missing.push("trusted bucket/path/storage-key derivation");
  }

  if (hasPublicUploadRisk(content) && !controls.privateStorage && !controls.ownership) {
    missing.push("private storage or controlled download/public-token policy");
  }

  return missing.length > 0
    ? missing.join(", ")
    : "server-side size, type/signature validation, safe filename, and safe storage";
}

function severityFor(sink: SinkMatch, content: string): UploadSeverity {
  if (
    sink.kind === "archive" ||
    sink.kind === "shell" ||
    sink.kind === "remote_import" ||
    sink.kind === "signed_url" ||
    hasTraversalOrActiveContentRisk(content) ||
    hasUnauthenticatedPublicUpload(content) ||
    (hasPublicUploadRisk(content) && /(?:\.html|\.svg|\.js|text\/html|image\/svg|javascript|public-read)/i.test(content))
  ) {
    return "critical";
  }

  if (sink.kind === "public_storage" || sink.kind === "provider" || sink.kind === "email") {
    return "high";
  }

  return "high";
}

function confidenceFor(
  controls: ControlEvidence,
  sink: SinkMatch,
  content: string,
): UploadConfidence {
  if (hasUnresolvedProtection(content)) return "low";
  if (controls.size || controls.type || controls.extension || controls.signature || controls.privateStorage) {
    return "medium";
  }
  if (sink.kind === "remote_import" || sink.kind === "archive") return "high";

  return "high";
}

function surfaceTypeFor(file: ClassifiedFile, content: string): string {
  const path = normalizePath(file.path || file.fileName);

  if (file.roles.includes(FileRole.SERVER_ACTION) || /["']use server["']/.test(content)) {
    return "server-action";
  }
  if (file.roles.includes(FileRole.API_ROUTE) || /\/api\//i.test(path)) return "api-route";
  if (/\b(?:GraphQLUpload|resolver|Mutation)\b/i.test(content)) return "graphql-resolver";
  if (/\b(?:publicProcedure|protectedProcedure|trpc)\b/i.test(content)) return "trpc-procedure";
  if (/\bfastify\.|app\.(?:post|put|patch)|router\.(?:post|put|patch)|new\s+Hono|@Post\(/i.test(content)) {
    return "framework-route";
  }

  return "service";
}

function surfaceFor(file: ClassifiedFile, content: string): string {
  const routeMatch = content.match(/\b(?:app|router|fastify)\.(?:post|put|patch)\s*\(\s*["']([^"']+)["']/i);
  if (routeMatch?.[1]) return routeMatch[1];

  const functionMatch = content.match(/\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
  if (functionMatch?.[1]) return functionMatch[1];

  const path = normalizePath(file.path || file.fileName);

  if (/\/api\//i.test(path)) {
    return `/${path.split("/api/")[1]?.replace(/\/route\.[cm]?[jt]sx?$/i, "") ?? path}`;
  }

  return path.includes("/") ? path.split("/").at(-1) ?? path : path;
}

function problemFor(sink: SinkMatch, missingControl: string): string {
  return `The upload flow reaches ${sink.label} before proving ${missingControl}.`;
}

function evidenceFor(input: {
  file: ClassifiedFile;
  source: PatternMatch;
  sink: SinkMatch;
  missingControl: string;
  severity: UploadSeverity;
  confidence: UploadConfidence;
}): string {
  const problem = problemFor(input.sink, input.missingControl);

  return [
    `ruleId: ${RULE_ID}`,
    "title: User upload reaches storage or processing without sufficient validation",
    `surface: ${surfaceFor(input.file, input.file.content)}`,
    `surfaceType: ${surfaceTypeFor(input.file, input.file.content)}`,
    `uploadSource: ${input.source.label}`,
    `sink: ${input.sink.label}`,
    `missingControl: ${input.missingControl}`,
    `problem: ${problem}`,
    `evidence: ${input.source.label} flows to ${input.sink.label}; controls before sink are incomplete or not enforced; raw uploaded file contents are not included`,
    `severity: ${input.severity}`,
    `confidence: ${input.confidence}`,
    `file: ${normalizePath(input.file.path || input.file.fileName)}`,
    `line: ${input.sink.line}`,
    "recommendation: Validate upload size and count before reading, allowlist expected extensions and file signatures, generate server-side filenames/storage keys, store files outside public webroot or in private buckets, and serve downloads only through authorized handlers.",
  ].join("; ");
}

function detectUploadRisk(file: ClassifiedFile): AuditV2DetectionResult[] {
  const content = file.content;
  const clean = stripComments(content);

  if (content.trim().length === 0) return [];
  if (isSafeFile(file)) return [];
  if (!isRelevantRole(file)) return [];
  if (hasInternalGeneratedFileOnly(clean)) return [];

  const source = findEarliestSource(clean);
  const sink = findEarliestSink(clean);

  if (!source || !sink) return [];

  const controls = controlsBefore(content, sink.index);

  if (isFileValidatedEnough(controls, sink, content)) return [];

  const missingControl = missingControlFor(controls, sink, content);
  const confidence = confidenceFor(controls, sink, content);
  const severity: UploadSeverity =
    confidence === "low" ? "info" : severityFor(sink, content);

  return [
    {
      status: "found",
      patternId: PATTERN_ID,
      severity,
      line: sink.line || source.line,
      confidence,
      evidence: evidenceFor({
        file,
        source,
        sink,
        missingControl,
        severity,
        confidence,
      }),
    },
  ];
}

export const uploadValidationV2Detector: AuditV2PatternDetector = {
  patternId: PATTERN_ID,

  detect(file: ClassifiedFile): AuditV2DetectionResult[] {
    return detectUploadRisk(file);
  },
};
