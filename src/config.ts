import * as vscode from "vscode";

const SECTION = "vscode-openapify";

/** Swagger UI options that can be set by the user. */
export interface PreviewOptions {
  docExpansion: "list" | "full" | "none";
  filter: boolean;
  persistAuthorization: boolean;
}

/**
 * Gets the port of the preview server; 0 lets the OS pick a free one.
 */
export const getPreviewPort = (): number =>
  vscode.workspace.getConfiguration(SECTION).get("preview.port", 0);

/**
 * Gets the Swagger UI options of the preview.
 */
export const getPreviewOptions = (): PreviewOptions => {
  const config = vscode.workspace.getConfiguration(`${SECTION}.preview`);

  return {
    docExpansion: config.get("docExpansion", "list"),
    filter: config.get("filter", false),
    persistAuthorization: config.get("persistAuthorization", false)
  };
};

/**
 * Checks if OpenAPI/Swagger files should be validated.
 */
export const isValidationEnabled = (): boolean =>
  vscode.workspace.getConfiguration(SECTION).get("validation.enabled", true);

/**
 * Checks if a configuration change affects the validation settings.
 */
export const affectsValidation = (
  event: vscode.ConfigurationChangeEvent
): boolean => event.affectsConfiguration(`${SECTION}.validation`);
