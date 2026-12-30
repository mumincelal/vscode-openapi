import YAML from "js-yaml";
import OpenAPI30Schema from "../schemas/openapi-3.0.json";
import OpenAPI31Schema from "../schemas/openapi-3.1.json";
import OpenAPI31SchemaObject from "../schemas/openapi-3.1-schema-object.json";
import Swagger20Schema from "../schemas/swagger-2.0.json";
import { adaptSchema } from "./schema.adapter";

export type SchemaName = "swagger" | "openapi" | "openapi-3.1";

// Only the line is needed, so this also works while the rest of the document
// cannot be parsed, e.g. because a property is being typed
const VERSION_LINE = /^(["']?)(?:swagger|openapi)\1\s*:.*$/m;

/**
 * Finds the schema for a document.
 * @param content - The content of a YAML document.
 * @returns The name of the schema, or undefined if the document is something
 * else or has an unsupported version.
 */
export const getSchemaName = (content: string): SchemaName | undefined => {
  const line = content.match(VERSION_LINE)?.[0];
  const { swagger, openapi } =
    (line && parseVersions(line)) || parseVersions(content) || {};

  if (swagger === "2.0") {
    return "swagger";
  }

  if (typeof openapi === "string") {
    if (/^3\.0\.\d(-.+)?$/.test(openapi)) {
      return "openapi";
    }
    if (/^3\.1\.\d+(-.+)?$/.test(openapi)) {
      return "openapi-3.1";
    }
  }

  return undefined;
};

/**
 * Creates the JSON Schema with a name.
 * @param name - The name that getSchemaName returned.
 */
export const createSchema = (name: SchemaName): object => {
  switch (name) {
    case "swagger":
      return Swagger20Schema;
    case "openapi":
      return OpenAPI30Schema;
    case "openapi-3.1":
      // The official schema allows everything in a Schema Object, because an
      // API can choose another dialect of JSON Schema
      return adaptSchema({
        ...OpenAPI31Schema,
        title: "OpenAPI 3.1",
        $defs: { ...OpenAPI31Schema.$defs, schema: OpenAPI31SchemaObject }
      });
  }
};

const parseVersions = (
  content: string
): { swagger?: unknown; openapi?: unknown } | undefined => {
  try {
    const parsed = YAML.load(content);
    return typeof parsed === "object" && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
};
