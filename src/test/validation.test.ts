import assert from "node:assert/strict";
import * as vscode from "vscode";
import { buildPositionIndex } from "../utils/position.util";
import { DiagnosticsService } from "../validation/diagnostics.service";
import { toValidationErrors } from "../validation/validation.errors";
import { ValidationService } from "../validation/validation.service";
import { fixtureUri, openFixture } from "./helpers";

suite("validation", () => {
  const service = new ValidationService();

  // Validates content as if it was unsaved text of a file in the fixtures
  const validate = async (content: string, language = "yaml") => {
    const { uri } = await vscode.workspace.openTextDocument(
      fixtureUri("v1", "openapi.yaml")
    );
    const document = await vscode.workspace.openTextDocument({
      content,
      language
    });
    const errors = await service.validate({
      uri,
      languageId: language,
      getText: () => document.getText()
    } as vscode.TextDocument);

    // [message, highlighted text, line]
    return errors.map(({ message, start, end }) => {
      if (start === undefined) {
        return [message, undefined, undefined];
      }
      const from = document.positionAt(start);
      const to =
        end === undefined
          ? document.lineAt(from.line).range.end
          : document.positionAt(end);
      return [message, document.getText(new vscode.Range(from, to)), from.line];
    });
  };

  const HEADER = 'openapi: 3.0.3\ninfo: {title: t, version: "1"}\n';

  test("accepts valid files", async () => {
    for (const segments of [["v1", "openapi.yaml"], ["swagger.json"]]) {
      const { document } = await openFixture(...segments);
      assert.deepEqual(await service.validate(document), []);
    }
  });

  test("accepts recursive schemas", async () => {
    assert.deepEqual(
      await validate(`${HEADER}paths: {}
components:
  schemas:
    Node:
      type: object
      properties:
        next:
          $ref: "#/components/schemas/Node"
`),
      []
    );
  });

  test("points schema errors to the exact node", async () => {
    assert.deepEqual(
      await validate(`${HEADER}paths:
  /a:
    get:
      parameters:
        - name: x
          in: header
          schema: {type: text}
      responses:
        "200": {}
    post:
      respnses: {}
`),
      [
        [
          "Value must be one of: array, boolean, integer, number, object, string",
          "text",
          8
        ],
        ['Missing required property "description"', "200", 10],
        ['Missing required property "responses"', "post", 11],
        ['Property "respnses" is not allowed here', "respnses", 12]
      ]
    );
  });

  test("supports JSON", async () => {
    assert.deepEqual(
      await validate(
        `{
\t"openapi": "3.0.3",
\t"info": { "title": "t" },
\t"paths": {}
}`,
        "json"
      ),
      [['Missing required property "version"', "info", 2]]
    );
  });

  test("supports OpenAPI 3.1", async () => {
    const errors = await validate(`openapi: 3.1.0
info: {title: t, version: "1"}
paths:
  /a:
    get:
      parameters:
        - name: x
          in: nowhere
          schema: {type: string}
`);

    assert.deepEqual(errors, [
      ["Value must be one of: query, header, path, cookie", "nowhere", 7]
    ]);
  });

  test("reports an error in a shared component once, where it is", async () => {
    const response = '"200": {$ref: "#/components/responses/Shared"}';

    assert.deepEqual(
      await validate(`${HEADER}paths:
  /a:
    get: {responses: {${response}}}
  /b:
    get: {responses: {${response}}}
components:
  responses:
    Shared: {descr: typo}
`),
      [
        ['Missing required property "description"', "Shared", 9],
        ['Property "descr" is not allowed here', "descr", 9]
      ]
    );
  });

  test("reports every broken $ref", async () => {
    const errors = await validate(`${HEADER}paths: {}
components:
  schemas:
    A: {$ref: "#/components/schemas/Nope"}
    B: {$ref: "./nope.yaml"}
    C: {$ref: "./shared.yaml#/Valid"}
`);

    assert.deepEqual(
      errors.map(([, text, line]) => [text, line]).sort(),
      [
        ["#/components/schemas/Nope", 5],
        ["./nope.yaml", 6]
      ].sort()
    );
  });

  test("points errors of other files to the $ref to that file", async () => {
    const errors = await validate(`${HEADER}paths: {}
components:
  schemas:
    A: {$ref: "./shared.yaml#/Broken"}
`);

    assert.equal(errors.length, 1);
    assert.match(String(errors[0][0]), /^shared\.yaml: .*does-not-exist/);
    assert.deepEqual(errors[0].slice(1), ["./shared.yaml#/Broken", 5]);
  });

  test("points missing nodes of other files to the exact $ref", async () => {
    const errors = await validate(`${HEADER}paths: {}
components:
  schemas:
    A: {$ref: "./shared.yaml#/Valid"}
    B: {$ref: "./shared.yaml#/Nope"}
    C: {$ref: "./shared.yaml#/No%20pe"}
`);

    assert.deepEqual(
      errors.map(([, text, line]) => [text, line]),
      [
        ["./shared.yaml#/Nope", 6],
        ["./shared.yaml#/No%20pe", 7]
      ]
    );
  });

  test("finds the $ref to another file on every system", () => {
    const content = 'a: {$ref: "../my%20models/shared.yaml#/Nope"}\n';
    const getText = (filePath: string, source: string, message: string) => {
      const [{ start, end }] = toValidationErrors(
        { errors: [{ message, source, path: ["a"] }] },
        buildPositionIndex(content),
        filePath
      );
      return content.slice(start ?? 0, end ?? 0);
    };

    for (const [filePath, source] of [
      ["/work/api/openapi.yaml", "/work/my models/shared.yaml"],
      ["d:\\work\\api\\openapi.yaml", "d:/work/my models/shared.yaml"]
    ]) {
      for (const message of ['Missing "#/Nope"', "Broken $ref in the file"]) {
        assert.equal(
          getText(filePath, source, message),
          "../my%20models/shared.yaml#/Nope",
          `${filePath}: ${message}`
        );
      }
    }
  });

  test("points Swagger 2.0 checks to the operation or parameter", async () => {
    const validateSwagger = (paths: string) =>
      validate(`swagger: "2.0"
info: {title: t, version: "1"}
paths:
${paths}`);
    const responses = 'responses: {"200": {description: ok}}';

    assert.deepEqual(
      await validateSwagger(`  /a: {get: {${responses}}}
  /a/{id}:
    get: {${responses}}
`),
      [["/paths/a/{id}/get is missing path parameter(s) for {id}", "get", 5]]
    );
    assert.deepEqual(
      await validateSwagger(`  /a: {get: {operationId: x, ${responses}}}
  /b: {get: {operationId: x, ${responses}}}
`),
      [["Duplicate operation id 'x'", "x", 4]]
    );
    assert.deepEqual(
      await validateSwagger(`  /a:
    get:
      parameters:
        - {name: ok, in: query, type: string}
        - {name: list, in: query, type: array}
      ${responses}
`),
      [
        [
          '/paths/a/get/parameters/list is an array, so it must include an "items" schema',
          "{name: list, in: query, type: array}",
          7
        ]
      ]
    );
  });

  test("points version mistakes to the value", async () => {
    assert.deepEqual(
      await validate(
        "openapi: 4.0.0\ninfo: {title: t, version: 1.0}\npaths: {}\n"
      ),
      [
        [
          'Unsupported OpenAPI version "4.0.0". Supported versions are 3.0.x and 3.1.x',
          "4.0.0",
          0
        ],
        [
          'API version must be a string, so put it in quotes (e.g. "1.0")',
          "1.0",
          1
        ]
      ]
    );
    assert.equal(
      (await validate("openapi: 3.1\ninfo: {title: t}\n"))[0][1],
      "3.1"
    );
  });

  test("points syntax errors to their position", async () => {
    const [yaml] = await validate("openapi: 3.0.3\ninfo: {}\n bad: 1\n");
    assert.match(String(yaml[0]), /^Invalid YAML: [^\n]+$/);
    assert.equal(yaml[2], 2);

    const [json] = await validate(
      '{\n  "openapi": "3.0.3",\n  "info" 1\n}',
      "json"
    );
    assert.match(String(json[0]), /^Invalid JSON: /);
    assert.equal(json[2], 2);
  });

  test("ignores broken files that are not specs", async () => {
    assert.deepEqual(await validate("name: [\n"), []);
    assert.deepEqual(await validate("{", "json"), []);
  });

  test("validates unsaved changes", async () => {
    const editor = await openFixture("v1", "openapi.yaml");
    try {
      await editor.edit((builder) =>
        builder.replace(
          editor.document.lineAt(2).range,
          "  titel: Users API v1"
        )
      );
      const errors = await service.validate(editor.document);
      assert.ok(editor.document.isDirty);
      assert.deepEqual(
        errors.map(({ start }) =>
          start === undefined ? -1 : editor.document.positionAt(start).line
        ),
        [1, 2]
      );
    } finally {
      await vscode.commands.executeCommand(
        "workbench.action.revertAndCloseActiveEditor"
      );
    }
  });

  test("highlights errors without a position at the keyword", async () => {
    const diagnostics = new DiagnosticsService();
    try {
      const { document } = await openFixture("invalid.yaml");
      diagnostics.updateDiagnostics(document, [
        { message: "exact", start: 9, end: 14 },
        { message: "unknown" }
      ]);
      const ranges = vscode.languages
        .getDiagnostics(document.uri)
        .filter(({ message }) => ["exact", "unknown"].includes(message))
        .map(({ range }) => document.getText(range));
      assert.deepEqual(ranges, ["3.0.3", "openapi"]);
    } finally {
      diagnostics.dispose();
    }
  });
});
