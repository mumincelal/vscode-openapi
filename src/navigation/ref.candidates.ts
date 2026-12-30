import { getParent, isComponent, isSpec } from "./ref.component";
import type { RefFile } from "./ref.file";
import { type ComponentKind, getKind } from "./ref.stub";

const METHODS = "get,put,post,delete,options,head,patch,trace,query".split(",");
const SCHEMA_KEYS =
  "properties,allOf,anyOf,oneOf,not,enum,const,items,additionalProperties".split(
    ","
  );
const SCHEMA_TYPE = /^(object|array|string|number|integer|boolean|null|file)$/;
const SECURITY_TYPE = /^(apiKey|http|oauth2|openIdConnect|basic|mutualTLS)$/;

/**
 * Finds the nodes that a $ref can point to.
 * @param file - The file to search.
 * @param kind - The kind of component, or undefined for every kind.
 * @param isStrict - Whether to leave out nodes that are probably no component,
 * because the file can be about anything.
 * @returns The JSON Pointers of the nodes.
 */
export const getCandidates = (
  file: RefFile,
  kind: ComponentKind | undefined,
  isStrict: boolean
): string[] => {
  if (isSpec(file)) {
    return file
      .getObjects()
      .filter(
        (pointer) =>
          isComponent(file, pointer) && (!kind || getKind(pointer, "") === kind)
      );
  }

  // A file can be a component itself
  const fileKinds = guessKinds(file, "");
  if (fileKinds.length > 0) {
    return !kind || fileKinds.includes(kind) ? [""] : [];
  }

  const kinds = new Map(
    file
      .getObjects()
      .filter((pointer) => isComponent(file, pointer))
      .map((pointer) => [pointer, guessKinds(file, pointer)])
  );
  const isKnown = (pointer: string) => !!kinds.get(pointer)?.length;
  const groups = new Set([...kinds.keys()].filter(isKnown).map(getParent));

  return [...kinds]
    .filter(([pointer, guessed]) =>
      // Not a part of another component
      isKnown(getParent(pointer))
        ? false
        : guessed.length > 0
          ? !kind || guessed.includes(kind)
          : !isStrict && !groups.has(pointer)
    )
    .map(([pointer]) => pointer);
};

/** Guesses the kinds of a component by its properties. */
const guessKinds = (file: RefFile, pointer: string): ComponentKind[] => {
  const has = (key: string) => file.has(`${pointer}/${key}`);
  const type = file.getText(`${pointer}/type`) ?? "";

  if (has("$ref")) {
    return [
      "schemas",
      "responses",
      "parameters",
      "examples",
      "requestBodies",
      "headers",
      "securitySchemes",
      "links",
      "callbacks",
      "pathItems"
    ];
  }
  if (SECURITY_TYPE.test(type)) {
    return ["securitySchemes"];
  }
  if (has("in") && has("name")) {
    return ["parameters"];
  }
  if (METHODS.some((method) => file.isObject(`${pointer}/${method}`))) {
    return ["pathItems"];
  }
  if (SCHEMA_TYPE.test(type) || has("type/0") || SCHEMA_KEYS.some(has)) {
    return ["schemas"];
  }
  if (has("content")) {
    return ["responses", "requestBodies"];
  }
  if (has("schema")) {
    return has("description") ? ["headers", "responses"] : ["headers"];
  }
  if (has("operationId") || has("operationRef")) {
    return ["links"];
  }
  if (has("value") || has("externalValue")) {
    return ["examples"];
  }
  // Many other files have a description too, e.g. package.json
  if (has("description") && !has("name") && !has("version")) {
    return ["responses"];
  }
  return [];
};
