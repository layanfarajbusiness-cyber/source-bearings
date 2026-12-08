# Rule Accuracy Pack 020: Upload Validation / Unsafe File Upload

Detector: `P11-V2`

External rule ID: `SEC-FILE-UPLOAD-VALIDATION-001`

Contract status after this pack: full

## Scope

P11 reports unsafe upload handling when a user-controlled file, blob, stream, archive, document, media file, base64 payload, data URL, remote file URL, or object-storage callback value reaches file storage, public serving, signed URL creation, parsing, extraction, processing, forwarding, or downstream provider work without sufficient server-side controls before the sink.

The detector requires both an upload source and a meaningful file sink. It does not report every route that uses `FormData`, static file reads, server-generated file writes, or generic upload utilities that only define safe validation.

## Reportable Sources

- `request.formData()`, FormData file fields, multipart upload middleware, `req.file`, `req.files`, multer, formidable, busboy, multiparty, and fileUpload handlers.
- Next.js route handlers and server actions receiving `File`, `Blob`, `arrayBuffer`, stream, or FormData files.
- Express, Fastify, Koa, Hono, NestJS, GraphQL Upload, tRPC, base64 uploads, data URLs, remote file URLs, and object-storage direct-upload callbacks.
- User-controlled filename, path, extension, content type, size, bucket, object key, storage key, or provider metadata.

## Reportable Sinks

- Local file writes, public/static/uploads/webroot writes, Supabase Storage, S3/R2/GCS/Azure/blob uploads, public buckets, public URLs, and signed URLs.
- Image processors, PDF/document parsers, CSV imports, archive extraction, shell commands, email forwarding, LLM/OCR/provider forwarding, and direct-upload completion callbacks.
- Response `Content-Type` or inline serving based on user-provided file metadata.

## Valid Protections

- Server-side maximum file size and file count before buffering, storage, parsing, extraction, or forwarding.
- Allowed extension checks after filename normalization/decoding, plus MIME/content-type allowlists and magic-byte/file-signature validation where applicable.
- Server-generated filenames/storage keys, path traversal prevention, safe basename/path normalization, private storage outside webroot, and no execution permission.
- Controlled public access through authorized download handlers, verified share/public tokens, `Content-Disposition: attachment`, `nosniff`, and safe content types.
- SVG/HTML/JS blocking or sanitization, AV/malware/CDR/sandbox enforcement for high-risk files where policy requires it.
- Archive traversal, symlink, entry count, total uncompressed size, and decompression-bomb protections.
- Remote URL import SSRF controls, allow/block lists, timeout, maximum size, content-type/signature checks, and safe storage.
- CSV row, column, size, and schema limits.
- Signed URL generation only after auth/ownership and safe object-key validation.

## Invalid Protections

- Frontend `accept`, client-side file checks, hidden UI, comments, TODOs, CSRF/CORS, rate limits, auth-only guards, provider metadata, `.gitignore`, or env-ignore controls.
- Trusting only `file.type`, `Content-Type`, original extension, denylist checks, `includes`, `endsWith`, UUID filenames, random URLs, private buckets, or generated names.
- Validator, file-type, AV, or CDR helper imported but unused; validation result computed but ignored; validation after storage, public URL generation, parsing, extraction, serving, or forwarding.
- Unresolved helpers treated as high-confidence proof.

## Corpus

- 60 positive fixtures.
- 40 negative fixtures.
- 15 manual-review fixtures.

The corpus lives in `tests/audit/unit/audit-v2/upload-validation-detector-v2.test.ts` and covers Next.js routes, server actions, Express/Fastify/Hono-style handlers, GraphQL Upload, tRPC/base64, data URLs, remote imports, object-storage callbacks, original filename/key risks, public/webroot storage, signed/public URLs, active content, parsers, archives, CSV imports, provider/email forwarding, shell execution, ignored validators, ignored AV, frontend-only controls, and safe-file exclusions.

## Evidence

Findings include `ruleId`, `surface`, `surfaceType`, `uploadSource`, `sink`, `missingControl`, `problem`, `evidence`, `severity`, `confidence`, `file`, `line`, and `recommendation`.

Evidence must not include raw uploaded file contents or user-provided payload values.

## Duplicate Boundary

P11 owns upload validation, safe filename/path/key generation, safe storage, parsing, extraction, signing, serving, and forwarding controls before or during upload. P02 owns public exposure of already stored sensitive material. P04 owns missing route authentication. P05 owns server action auth. P06 owns object ownership and downloads. P12 owns abuse throttling unless file-specific upload controls are missing. P16 owns serving headers. P21 owns broader SaaS boundary continuity. P01, P03, P08, P10, P13, P14, P15, P17, P18, and P19 remain distinct unless a separate risk exists.
