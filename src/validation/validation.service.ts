import SwaggerParser from "@apidevtools/swagger-parser";
import type * as vscode from "vscode";
import { Logger } from "../logger";
import { isSpecDocument } from "../utils/document.util";
import { parseDocumentContent } from "../utils/parser.util";
import { buildPositionIndex, type PositionIndex } from "../utils/position.util";
import type { ValidationError } from "./diagnostics.service";
import {
  createError,
  toParseError,
  toValidationErrors
} from "./validation.errors";

type SpecDocument = Awaited<ReturnType<typeof SwaggerParser.parse>>;

interface ParsedSpec {
  swagger?: unknown;
  openapi?: unknown;
  info?: { version?: unknown };
  paths?: object;
}

export class ValidationService {
  /**
   * Validates a text document containing an OpenAPI/Swagger specification,
   * including unsaved changes.
   * @param document - The text document to validate.
   * @returns An array of validation errors, or an empty array if valid.
   */
  async validate(document: vscode.TextDocument): Promise<ValidationError[]> {
    if (!isSpecDocument(document)) {
      return [];
    }

    const content = document.getText();
    let parsed: ParsedSpec;

    try {
      parsed = parseDocumentContent(content, document.languageId) as ParsedSpec;
    } catch (error) {
      return [toParseError(error, content)];
    }

    if (!this.isOpenApiDocument(parsed)) {
      return [];
    }

    const positions = this.indexPositions(content);

    // Pre-validation checks
    const preCheckErrors = this.preCheck(parsed, positions);
    if (preCheckErrors.length > 0) {
      return preCheckErrors;
    }

    // Full validation using SwaggerParser
    return this.validateWithParser(document.uri.fsPath, parsed, positions);
  }

  /**
   * Checks if the parsed content is an OpenAPI/Swagger document.
   * @param parsed - The parsed content.
   * @returns True if it's an OpenAPI/Swagger document.
   */
  private isOpenApiDocument(parsed: ParsedSpec | null): boolean {
    if (!parsed || typeof parsed !== "object") {
      return false;
    }

    return !!(parsed.swagger || parsed.openapi);
  }

  /**
   * Indexes the positions in the document. Without them errors are still
   * reported, but not at their exact position.
   */
  private indexPositions(content: string): PositionIndex {
    try {
      return buildPositionIndex(content);
    } catch (error) {
      Logger.warn(
        `Failed to index positions for validation: ${error instanceof Error ? error.message : String(error)}`
      );
      return new Map();
    }
  }

  /**
   * Performs pre-validation checks for common issues.
   * @param parsed - The parsed specification.
   * @param positions - The position index of the document.
   * @returns An array of validation errors.
   */
  private preCheck(
    parsed: ParsedSpec,
    positions: PositionIndex
  ): ValidationError[] {
    const errors: ValidationError[] = [];
    const addError = (message: string, pointer = "") =>
      errors.push(createError(message, positions, pointer));

    // Check Swagger 2.0 version
    if (parsed.swagger && parsed.swagger !== "2.0") {
      addError(
        'Unrecognized Swagger version. Expected "2.0" (must be a string type)',
        "/swagger"
      );
    }

    // Check OpenAPI version (3.0.x or 3.1.x)
    const openApiVersion = String(parsed.openapi ?? "");
    if (parsed.openapi && !/^3\.[01]\.\d+(-.+)?$/.test(openApiVersion)) {
      addError(
        `Unsupported OpenAPI version "${openApiVersion}". Supported versions are 3.0.x and 3.1.x`,
        "/openapi"
      );
    }

    // Check for required 'info' property
    if (!parsed.info) {
      addError('Missing required property "info"');
    } else if (typeof parsed.info.version === "number") {
      addError(
        'API version must be a string, so put it in quotes (e.g. "1.0")',
        "/info/version"
      );
    }

    // Check for required 'paths' property (OpenAPI 3.0.x and Swagger 2.0)
    // Note: paths is optional in OpenAPI 3.1.x with webhooks
    if (!parsed.paths && (parsed.swagger || openApiVersion.startsWith("3.0"))) {
      addError('Missing required property "paths"', "/paths");
    }

    return errors;
  }

  /**
   * Validates the specification using SwaggerParser.
   * @param filePath - The file path of the specification, to resolve $refs.
   * @param parsed - The parsed specification.
   * @param positions - The position index of the document.
   * @returns An array of validation errors.
   */
  private async validateWithParser(
    filePath: string,
    parsed: ParsedSpec,
    positions: PositionIndex
  ): Promise<ValidationError[]> {
    try {
      // Continue on error to get every broken $ref, with its location
      await SwaggerParser.validate(filePath, parsed as SpecDocument, {
        continueOnError: true
      });

      Logger.info(`Validation successful for: ${filePath}`);
      return [];
    } catch (error) {
      Logger.warn(
        `Validation error: ${error instanceof Error ? error.message : String(error)}`
      );
      return toValidationErrors(error, positions, filePath);
    }
  }
}
