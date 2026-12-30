import type { RefFile } from "./ref.file";

/** The names that OpenAPI allows. They need no escaping in a $ref. */
export const VALID_NAME = /^[\w.-]+$/;

/** Where the components of a spec are. */
export const OPENAPI_COMPONENT = /^\/components\/[^/]+\/[^/]+$/;
export const SWAGGER_COMPONENT =
  /^\/(definitions|parameters|responses|securityDefinitions)\/[^/]+$/;

// Files without a spec have no fixed structure. These are the keys in them that
// have a meaning in OpenAPI or JSON Schema, and the parents of such keys.
const KEYWORD =
  /^(get|put|post|delete|options|head|patch|trace|query|default|[1-5](\d\d|XX)|components|paths|webhooks|schemas|responses|parameters|examples?|requestBody|requestBodies|headers|securitySchemes|links|callbacks|pathItems|definitions|securityDefinitions|\$defs|properties|patternProperties|additionalProperties|items|prefixItems|allOf|anyOf|oneOf|not|schema|content)$/;
const KEYWORD_PARENT =
  /^\/(paths|webhooks|properties|patternProperties|content)\//;

/** Checks if a file is a spec, and not a file that only has components. */
export const isSpec = (file: RefFile): boolean =>
  file.has("/openapi") || file.has("/swagger");

/** Gets the pointer of the parent of a node. */
export const getParent = (pointer: string): string =>
  pointer.slice(0, pointer.lastIndexOf("/"));

/** Gets the name of a node. */
export const getName = (pointer: string): string =>
  unescapeSegment(pointer.slice(pointer.lastIndexOf("/") + 1));

export const unescapeSegment = (segment: string): string =>
  segment.replace(/~1/g, "/").replace(/~0/g, "~");

/**
 * Checks if a node is a component. In files without a spec it is a guess, based
 * on where the node is.
 */
export const isComponent = (file: RefFile, pointer: string): boolean => {
  if (!file.isProperty(pointer)) {
    return false;
  }
  if (file.has("/openapi")) {
    return OPENAPI_COMPONENT.test(pointer);
  }
  if (file.has("/swagger")) {
    return SWAGGER_COMPONENT.test(pointer);
  }

  return (
    OPENAPI_COMPONENT.test(pointer) ||
    (pointer.split("/").length <= 3 &&
      !KEYWORD.test(getName(pointer)) &&
      !KEYWORD_PARENT.test(pointer))
  );
};
