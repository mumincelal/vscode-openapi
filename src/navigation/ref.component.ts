import type { RefFile } from "./ref.file";

/** The names that OpenAPI allows. They need no escaping in a $ref. */
export const VALID_NAME = /^[\w.-]+$/;

/** Where the components of a spec are. */
export const OPENAPI_COMPONENT = /^\/components\/[^/]+\/[^/]+$/;
export const SWAGGER_COMPONENT =
  /^\/(definitions|parameters|responses|securityDefinitions)\/[^/]+$/;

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
