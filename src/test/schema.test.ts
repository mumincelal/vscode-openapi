import assert from "node:assert/strict";
import * as vscode from "vscode";
import { adaptSchema } from "../extension/schema.adapter";
import { getSchemaName } from "../extension/schema.provider";
import { activateExtension, waitFor } from "./helpers";

suite("property suggestions", () => {
  const HEADER = 'openapi: 3.1.0\ninfo: {title: t, version: "1"}\n';
  let documentCount = 0;

  suiteSetup(activateExtension);

  teardown(() =>
    vscode.commands.executeCommand("workbench.action.closeAllEditors")
  );

  // Opens an unsaved document with a name of its own. The YAML extension keeps
  // the content by name and version, and VS Code reuses names like "Untitled-1".
  const openContent = async (content: string) => {
    documentCount++;
    const document = await vscode.workspace.openTextDocument(
      vscode.Uri.parse(`untitled:suggestions-${documentCount}.yaml`)
    );
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), content);
    assert.ok(await vscode.workspace.applyEdit(edit));
    return document;
  };

  // Gets what is inserted for each suggestion at the "|" in the content
  const getSuggestions = async (content: string) => {
    const document = await openContent(content.replace("|", ""));
    // Not an offset, since documents have CRLF line endings on Windows
    const lines = content.slice(0, content.indexOf("|")).split("\n");
    const position = new vscode.Position(
      lines.length - 1,
      lines[lines.length - 1].length
    );
    // There are none until the YAML extension has started
    const items = await waitFor(async () => {
      const list = await vscode.commands.executeCommand<vscode.CompletionList>(
        "vscode.executeCompletionItemProvider",
        document.uri,
        position
      );
      const properties = list.items.filter(
        ({ kind }) => kind === vscode.CompletionItemKind.Property
      );
      return properties.length > 0 ? properties : undefined;
    }, "suggestions");

    return new Map(
      items.map(({ label, insertText }) => [
        typeof label === "string" ? label : label.label,
        typeof insertText === "string" ? insertText : insertText?.value
      ])
    );
  };

  const assertIncludes = (
    suggestions: Map<string, unknown>,
    ...names: string[]
  ) => {
    for (const name of names) {
      assert.ok(suggestions.has(name), `Missing ${name}`);
    }
  };

  test("knows what is new in OpenAPI 3.1", async () => {
    const root = await getSuggestions(`${HEADER}|`);
    assertIncludes(root, "webhooks", "jsonSchemaDialect", "paths");
    assert.ok(!root.has("info"));

    assertIncludes(
      await getSuggestions(`${HEADER}components:\n  |`),
      "pathItems",
      "schemas"
    );
    assertIncludes(
      await getSuggestions(`${HEADER}webhooks:\n  added:\n    |`),
      "post",
      "parameters"
    );
  });

  test("suggests the keywords of schemas, wherever they are", async () => {
    for (const content of [
      "components:\n  schemas:\n    A:\n      |",
      "components:\n  schemas:\n    A:\n      properties:\n        b:\n          |",
      "components:\n  schemas:\n    A:\n      allOf:\n        - |",
      "components:\n  parameters:\n    A:\n      schema:\n        |"
    ]) {
      const suggestions = await getSuggestions(HEADER + content);
      // Of JSON Schema 2020-12, and of OpenAPI
      assertIncludes(suggestions, "const", "examples", "prefixItems", "type");
      assertIncludes(suggestions, "discriminator", "example", "xml");
      assert.ok(!suggestions.has("nullable"));
    }
  });

  test("inserts properties that can be filled in", async () => {
    const root = await getSuggestions("openapi: 3.1.0\n|");
    assert.match(
      root.get("info") ?? "",
      /^info:\n {2}title: .*\n {2}version: /
    );
    assert.match(root.get("servers") ?? "", /^servers:\n {2}- url: /);

    const mediaType = await getSuggestions(
      `${HEADER}components:\n  requestBodies:\n    A:\n      content:\n        text/plain:\n          |`
    );
    assertIncludes(mediaType, "example", "examples");
    assert.match(mediaType.get("schema") ?? "", /^schema:\n\s*$/);
  });

  test("works while the document cannot be parsed", async () => {
    for (const version of ["3.0.3", "3.1.0"]) {
      assertIncludes(
        await getSuggestions(`openapi: ${version}
info: {title: t, version: "1"}
paths:
  /a:
    get:
      summ|
      responses: {}
`),
        "summary"
      );
    }
  });

  test("reports mistakes in OpenAPI 3.1, but nothing else", async () => {
    const { uri } = await openContent(`${HEADER}paths:
  /a:
    get:
      sumary: Typo
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema: {type: [string, "null"], x-any: 1, unknown: 1}
        default: {$ref: "#/components/responses/Error", description: Failed}
webhooks:
  added: {$ref: "#/components/pathItems/Added"}
components:
  pathItems:
    Added: {post: {summary: No responses}}
  responses:
    Error: {description: Failed}
  schemas:
    Any: true
`);
    const getErrors = () => vscode.languages.getDiagnostics(uri);
    await waitFor(() => getErrors().length > 0, "the error");

    assert.deepEqual(
      getErrors().map(({ message, range }) => [
        message.includes("sumary"),
        range.start.line
      ]),
      [[true, 5]]
    );
  });

  test("finds the schema of a document", () => {
    for (const [content, name] of [
      ['swagger: "2.0"\n', "swagger"],
      ["swagger: 2.0\n", undefined],
      ["openapi: 3.0.3\n", "openapi"],
      ["info: {}\r\n'openapi': '3.1.1' # latest\r\n", "openapi-3.1"],
      ["openapi: 3.1.10-rc1\n", "openapi-3.1"],
      ['{\n  "openapi": "3.1.0",\n  "info": {}\n}', "openapi-3.1"],
      ["openapi: 3.1.0\ninfo:\n  title: a\n  tit\n  b: [", "openapi-3.1"],
      ["openapi: 3.1\n", undefined],
      ["openapi: 3.2.0\n", undefined],
      ["openapi:\n", undefined],
      ["config:\n  openapi: 3.1.0\n", undefined],
      ["# openapi: 3.1.0\n", undefined],
      ["- [\n", undefined],
      ["", undefined]
    ]) {
      assert.equal(getSchemaName(content as string), name, content);
    }
  });

  test("adapts schemas without changing their meaning", () => {
    const $defs = {
      extensible: { $comment: "c", patternProperties: { "^x-": true } },
      text: { type: "string", minLength: 1 }
    };

    assert.deepEqual(
      adaptSchema({
        $ref: "#/$defs/extensible",
        type: "object",
        properties: {
          any: true,
          default: { type: "array", default: [{}] },
          flag: { type: "boolean", default: false },
          same: { $ref: "#/$defs/text" },
          // Cannot be merged, since both have a minimum
          longer: { $ref: "#/$defs/text", minLength: 2 },
          other: { $ref: "other.json", type: "string" }
        },
        $defs
      }),
      {
        type: "object",
        patternProperties: { "^x-": {} },
        properties: {
          any: {},
          default: { type: "array" },
          flag: { type: "boolean", default: false },
          same: { $ref: "#/$defs/text" },
          longer: { $ref: "#/$defs/text", minLength: 2 },
          other: { $ref: "other.json", type: "string" }
        },
        $defs: {
          extensible: { $comment: "c", patternProperties: { "^x-": {} } },
          text: $defs.text
        }
      }
    );
  });
});
