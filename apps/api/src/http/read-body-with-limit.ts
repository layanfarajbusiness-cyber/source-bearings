import type { IncomingMessage } from "node:http";

import { getServerConfig } from "@procli/shared/config/server-config";

export class PayloadTooLargeError extends Error {
  constructor(limitMb: number) {
    super(`Request payload is too large. Limit: ${limitMb} MB.`);
    this.name = "PayloadTooLargeError";
  }
}

function getPayloadLimitBytes(): {
  limitMb: number;
  limitBytes: number;
} {
  const limitMb = getServerConfig().maxPayloadMb;

  return {
    limitMb,
    limitBytes: Math.max(1, Math.floor(limitMb * 1024 * 1024)),
  };
}

export function readRequestBodyWithLimit(
  request: IncomingMessage,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const { limitMb, limitBytes } = getPayloadLimitBytes();

    let body = "";
    let bytesRead = 0;
    let rejected = false;

    request.setEncoding("utf8");

    request.on("data", (chunk: string) => {
      if (rejected) {
        return;
      }

      bytesRead += Buffer.byteLength(chunk, "utf8");

      if (bytesRead > limitBytes) {
        rejected = true;
        reject(new PayloadTooLargeError(limitMb));
        return;
      }

      body += chunk;
    });

    request.on("end", () => {
      if (!rejected) {
        resolve(body);
      }
    });

    request.on("error", (error) => {
      if (!rejected) {
        reject(error);
      }
    });
  });
}
