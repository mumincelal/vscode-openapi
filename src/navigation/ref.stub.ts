/** The kinds of components, named like their section in OpenAPI 3. */
export type ComponentKind =
  | "schemas"
  | "responses"
  | "parameters"
  | "examples"
  | "requestBodies"
  | "headers"
  | "securitySchemes"
  | "links"
  | "callbacks"
  | "pathItems";

/** What the kinds are called in messages. */
export const KIND_LABELS: Record<ComponentKind, string> = {
  schemas: "schema",
  responses: "response",
  parameters: "parameter",
  examples: "example",
  requestBodies: "request body",
  headers: "header",
  securitySchemes: "security scheme",
  links: "link",
  callbacks: "callback",
  pathItems: "path item"
};

// Properties that contain a component by name, besides the sections themselves
const PARENT_KINDS: Record<string, ComponentKind> = {
  definitions: "schemas",
  $defs: "schemas",
  properties: "schemas",
  patternProperties: "schemas",
  mapping: "schemas",
  securityDefinitions: "securitySchemes",
  paths: "pathItems",
  webhooks: "pathItems"
};

/**
 * Finds out what a $ref should point to.
 * @param target - The JSON Pointer of the target.
 * @param source - The JSON Pointer of the $ref.
 */
export const getKind = (target: string, source: string): ComponentKind => {
  const parent = target.split("/").at(-2);
  const segments = source.replace(/\/\$ref$/, "").split("/");

  return (
    getParentKind(parent) ??
    (segments.at(-1) === "requestBody"
      ? "requestBodies"
      : getParentKind(segments.at(-2))) ??
    "schemas"
  );
};

const getParentKind = (parent = ""): ComponentKind | undefined => {
  if (Object.hasOwn(KIND_LABELS, parent)) {
    return parent as ComponentKind;
  }
  return Object.hasOwn(PARENT_KINDS, parent) ? PARENT_KINDS[parent] : undefined;
};

/**
 * Creates the smallest component that is valid.
 * @param kind - The kind of component.
 * @param name - The name of the component.
 * @param isSwagger - Whether it is for Swagger 2.0.
 * @returns The component, or undefined if it depends on the rest of the API.
 */
export const createStub = (
  kind: ComponentKind,
  name: string,
  isSwagger: boolean
): object | undefined => {
  switch (kind) {
    case "schemas":
      return { type: "object" };
    case "responses":
      return { description: name };
    case "parameters":
      return {
        name,
        in: "query",
        ...(isSwagger ? { type: "string" } : { schema: { type: "string" } })
      };
    case "requestBodies":
      return {
        content: { "application/json": { schema: { type: "object" } } }
      };
    case "headers":
      return isSwagger ? { type: "string" } : { schema: { type: "string" } };
    case "securitySchemes":
      return isSwagger ? { type: "basic" } : { type: "http", scheme: "bearer" };
    case "links":
      // Needs an operation to link to
      return undefined;
    case "examples":
      return { value: {} };
    case "callbacks":
    case "pathItems":
      return {};
  }
};
