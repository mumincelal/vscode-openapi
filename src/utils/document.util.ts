import type * as vscode from "vscode";

const LANGUAGES = ["json", "yaml", "yml", "plaintext"];

// Matches the key anywhere it can start, so it also works for minified JSON and
// for documents that cannot be parsed while they are being edited.
const SPEC_KEY = /(?:^|[{,])\s*["']?(?:openapi|swagger)["']?\s*:/m;

/**
 * Checks if a document looks like an OpenAPI/Swagger file, without parsing it.
 * @param document - The text document to check.
 */
export const isSpecDocument = (document: vscode.TextDocument): boolean =>
  document.uri.scheme === "file" &&
  LANGUAGES.includes(document.languageId) &&
  SPEC_KEY.test(document.getText());
