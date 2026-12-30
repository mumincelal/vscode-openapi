import path from "node:path";
import { YAMLException } from "js-yaml";
import {
  appendPointer,
  decodeRef,
  findNearest,
  type PositionIndex,
  resolvePointer
} from "../utils/position.util";
import type { ValidationError } from "./diagnostics.service";

/** An error of Ajv, limited to the fields used here. */
interface SchemaError {
  instancePath: string;
  keyword: string;
  message?: string;
  params: Record<string, unknown>;
  propertyName?: string;
}

/** An error about a $ref that cannot be resolved. */
interface RefError {
  message: string;
  /** The file that contains the $ref. */
  source?: string;
  /** Location of the object with the $ref in that file. */
  path?: (string | number)[] | null;
}

// Only say that one of several alternatives failed, not why
const SUMMARY_KEYWORDS = ["oneOf", "anyOf", "if"];

/**
 * Converts an error of SwaggerParser to validation errors with positions.
 * @param error - The error thrown by SwaggerParser.
 * @param positions - The position index of the document.
 * @param filePath - The path of the document.
 * @returns The validation errors, without duplicates.
 */
export const toValidationErrors = (
  error: unknown,
  positions: PositionIndex,
  filePath: string
): ValidationError[] => {
  const { details, errors } = (error ?? {}) as {
    details?: SchemaError[];
    errors?: RefError[];
  };
  let result: ValidationError[];

  if (Array.isArray(details)) {
    result = getRelevantErrors(details).map((detail) =>
      fromSchemaError(detail, positions)
    );
  } else if (Array.isArray(errors)) {
    result = errors.map((refError) =>
      fromRefError(refError, positions, filePath)
    );
  } else {
    result = [fromSpecError(error, positions)];
  }

  // An error in a shared component is found once for every use of it
  return [
    ...new Map(
      result.map((item) => [`${item.start}:${item.end}:${item.message}`, item])
    ).values()
  ];
};

/**
 * Converts an error of the YAML or JSON parser to a validation error.
 * @param error - The error thrown by parseDocumentContent.
 * @param content - The content that could not be parsed.
 */
export const toParseError = (
  error: unknown,
  content: string
): ValidationError => {
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  const message = cause instanceof Error ? cause.message : String(cause);

  if (cause instanceof YAMLException) {
    return {
      message: `Invalid YAML: ${cause.reason}`,
      start: cause.mark?.position
    };
  }

  const position = message.match(/at position (\d+)/);
  return {
    message: `Invalid JSON: ${message}`,
    start: position ? Number(position[1]) : content.trimEnd().length
  };
};

/**
 * Creates a validation error for a node.
 * @param message - The error message.
 * @param positions - The position index of the document.
 * @param pointer - The JSON Pointer of the node in the source.
 * @param target - What to highlight. Values are only highlighted if they are
 * scalars, since arrays and objects can span many lines.
 */
export const createError = (
  message: string,
  positions: PositionIndex,
  pointer: string,
  target: "key" | "value" = "value"
): ValidationError => {
  const nearest = findNearest(positions, pointer);
  const position = nearest === undefined ? undefined : positions.get(nearest);

  if (!position) {
    return { message };
  }

  const { start, end, value } = position;
  if (target === "value" && nearest === pointer && value?.text) {
    return { message, start: value.start, end: value.end };
  }

  return { message, start, end };
};

/**
 * Removes errors that only follow from other errors. Most objects can also be a
 * reference, so any mistake in them also reports a missing $ref and a failed
 * oneOf.
 */
const getRelevantErrors = (errors: SchemaError[]): SchemaError[] => {
  const isSummary = ({ keyword }: SchemaError) =>
    SUMMARY_KEYWORDS.includes(keyword);
  const candidates = errors.filter(
    ({ keyword, params }) =>
      !(keyword === "required" && params.missingProperty === "$ref")
  );
  const explained = new Set<string>();

  for (const error of candidates) {
    if (!isSummary(error)) {
      // Explains every summary of the node itself and its ancestors
      let pointer = error.instancePath;
      while (pointer && !explained.has(pointer)) {
        explained.add(pointer);
        pointer = pointer.slice(0, pointer.lastIndexOf("/"));
      }
      explained.add("");
    }
  }

  const relevant = candidates.filter(
    (error) => !isSummary(error) || !explained.has(error.instancePath)
  );

  return relevant.length > 0 ? relevant : errors;
};

const fromSchemaError = (
  error: SchemaError,
  positions: PositionIndex
): ValidationError => {
  const { instancePath, keyword, params } = error;
  const property =
    params.additionalProperty ??
    params.unevaluatedProperty ??
    params.propertyName ??
    error.propertyName;

  if (typeof property === "string") {
    return createError(
      keyword === "additionalProperties" || keyword === "unevaluatedProperties"
        ? `Property "${property}" is not allowed here`
        : `Property name "${property}" ${error.message ?? "is invalid"}`,
      positions,
      resolvePointer(positions, appendPointer(instancePath, property)),
      "key"
    );
  }

  return createError(
    getMessage(error),
    positions,
    resolvePointer(positions, instancePath)
  );
};

const getMessage = ({
  keyword,
  message,
  params,
  instancePath
}: SchemaError) => {
  if (keyword === "required") {
    return `Missing required property "${params.missingProperty}"`;
  }

  if (keyword === "enum" && Array.isArray(params.allowedValues)) {
    return `Value must be one of: ${params.allowedValues.join(", ")}`;
  }

  return `${instancePath.slice(instancePath.lastIndexOf("/") + 1) || "Document"} ${message ?? "is invalid"}`;
};

const fromRefError = (
  { message, source, path: refPath }: RefError,
  positions: PositionIndex,
  filePath: string
): ValidationError => {
  // Parser errors of other files include a snippet of several lines
  const text = message.split("\n")[0];
  const file = normalizePath(filePath);

  const refPointer = `${(refPath ?? []).reduce<string>(appendPointer, "")}/$ref`;

  if (!source || normalizePath(source) === file) {
    return createError(text, positions, refPointer);
  }

  // The source of a missing pointer is the file without it, so the $ref itself
  // can still be in this file
  const [refFile, fragment] =
    positions.get(refPointer)?.value?.text.split(/#(.*)/s) ?? [];
  if (
    refFile &&
    fragment &&
    resolveFile(file, normalizePath(refFile)) === normalizePath(source) &&
    decodeRef(text).includes(`"#${decodeRef(fragment)}"`)
  ) {
    return createError(
      `${path.posix.basename(normalizePath(refFile))}: ${text}`,
      positions,
      refPointer
    );
  }

  // The broken $ref is in another file, so point to a $ref to that file
  for (const [pointer, { value }] of positions) {
    if (pointer.endsWith("/$ref") && value) {
      const target = normalizePath(value.text.split("#")[0]);
      if (target && resolveFile(file, target) === normalizePath(source)) {
        return createError(
          `${path.posix.basename(target)}: ${text}`,
          positions,
          pointer
        );
      }
    }
  }

  return { message: `${path.basename(source)}: ${text}` };
};

/**
 * Converts an error that only has a message. The Swagger 2.0 checks mention the
 * location in it, e.g. "/paths/users/{id}/get/parameters/name".
 */
const fromSpecError = (
  error: unknown,
  positions: PositionIndex
): ValidationError => {
  const message = (
    error instanceof Error ? error.message : String(error)
  ).replace(/^Validation failed\. /, "");

  const operationId = message.match(/^Duplicate operation id '(.*)'$/)?.[1];
  if (operationId !== undefined) {
    const duplicates = [...positions].filter(
      ([pointer, { value }]) =>
        /^\/paths\/[^/]+\/[^/]+\/operationId$/.test(pointer) &&
        value?.text === operationId
    );
    return createError(message, positions, duplicates[1]?.[0] ?? "");
  }

  let match = { pointer: "", length: 0 };
  for (const pointer of positions.keys()) {
    const location = getSpecLocation(positions, pointer);
    if (location.length > match.length && mentions(message, location)) {
      match = { pointer, length: location.length };
    }
  }

  return createError(message, positions, match.pointer);
};

/**
 * Formats a pointer like the messages of the Swagger 2.0 checks: not escaped,
 * without a slash between "/paths" and the path, and with the name of
 * parameters instead of their index.
 */
const getSpecLocation = (positions: PositionIndex, pointer: string): string => {
  const parameter = pointer.match(/^(.+\/parameters)\/\d+$/);
  const name = positions.get(`${pointer}/name`)?.value?.text;
  const named =
    parameter && name !== undefined
      ? appendPointer(parameter[1], name)
      : pointer;

  return named
    .replace(/^\/paths\/~1/, "/paths/")
    .replace(/~1/g, "/")
    .replace(/~0/g, "~");
};

const mentions = (message: string, location: string): boolean => {
  const index = message.indexOf(location);
  const next = message[index + location.length];
  return index !== -1 && (next === undefined || /[\s/']/.test(next));
};

/**
 * Resolves the file of a $ref. Goes by the path instead of the system, since
 * "d:/api" is a relative path everywhere but on Windows.
 * @param file - The normalized path of the file with the $ref.
 * @param target - The normalized path in the $ref.
 */
const resolveFile = (file: string, target: string): string => {
  const { dirname, resolve } = /^[a-z]:/i.test(file) ? path.win32 : path.posix;
  return resolve(dirname(file), target).replace(/\\/g, "/");
};

/** Makes file paths and the file URLs of SwaggerParser comparable. */
const normalizePath = (value: string): string => {
  const normalized = value.replace(/^file:\/\//, "").replace(/\\/g, "/");

  try {
    return decodeURIComponent(normalized);
  } catch {
    return normalized;
  }
};
