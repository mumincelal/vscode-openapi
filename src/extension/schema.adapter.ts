type JsonSchema = Record<string, unknown>;

// Keywords with a map of names. The maps of both sides can be merged.
const MAPS = ["properties", "patternProperties"];

/**
 * Rewrites a JSON Schema so the YAML extension can make good suggestions with
 * it. What is valid stays the same, except that extensions ("x-") in callbacks
 * can have any value, like in the specification.
 *
 * - A `$ref` with other keywords next to it is merged with them. Otherwise the
 *   extension does not know the type, and inserts "info" instead of "info:".
 * - Properties that allow everything are `{}` instead of `true`, which is not
 *   suggested.
 * - Defaults that are objects or arrays are removed, since they are inserted as
 *   "[object Object]".
 * @param root - The schema. It is not changed.
 */
export const adaptSchema = (root: JsonSchema): JsonSchema => {
  const adapt = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(adapt);
    }
    if (!isObject(value)) {
      return value;
    }

    return Object.fromEntries(
      Object.entries(mergeRef(value, root))
        .filter(([key, item]) => key !== "default" || !isStructure(item))
        .map(([key, item]) => [
          key,
          MAPS.includes(key) && isObject(item)
            ? mapValues(item, (schema) =>
                schema === true ? {} : adapt(schema)
              )
            : adapt(item)
        ])
    );
  };

  return adapt(root) as JsonSchema;
};

/** Merges a schema with the target of its $ref, unless they have a conflict. */
const mergeRef = (schema: JsonSchema, root: JsonSchema): JsonSchema => {
  const { $ref, ...rest } = schema;
  if (typeof $ref !== "string" || Object.keys(rest).length === 0) {
    return schema;
  }

  const target = getTarget($ref, root);
  if (!target) {
    return schema;
  }

  const { $comment, ...merged } = mergeRef(target, root);
  for (const [key, value] of Object.entries(rest)) {
    const other = merged[key];
    if (other === undefined) {
      merged[key] = value;
    } else if (
      MAPS.includes(key) &&
      isObject(value) &&
      isObject(other) &&
      !Object.keys(value).some((name) => name in other)
    ) {
      merged[key] = { ...value, ...other };
    } else {
      return schema;
    }
  }

  return merged;
};

const getTarget = ($ref: string, root: JsonSchema): JsonSchema | undefined => {
  if (!$ref.startsWith("#/")) {
    return undefined;
  }

  let node: unknown = root;
  for (const key of $ref.slice(2).split("/")) {
    node = isObject(node) ? node[key] : undefined;
  }
  return isObject(node) ? node : undefined;
};

const isStructure = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

const isObject = (value: unknown): value is JsonSchema =>
  isStructure(value) && !Array.isArray(value);

const mapValues = (map: JsonSchema, change: (value: unknown) => unknown) =>
  Object.fromEntries(
    Object.entries(map).map(([key, value]) => [key, change(value)])
  );
