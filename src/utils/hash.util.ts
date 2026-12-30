import { createHash } from "node:crypto";

export const hashString = (data: string): string =>
  createHash("sha256").update(data).digest("hex");
