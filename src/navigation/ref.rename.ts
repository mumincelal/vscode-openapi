import * as vscode from "vscode";
import {
  getName,
  getParent,
  isSpec,
  OPENAPI_COMPONENT,
  SWAGGER_COMPONENT,
  VALID_NAME
} from "./ref.component";
import type { RefFile, RefTarget } from "./ref.file";
import type { RefRepository } from "./ref.repository";
import { RefResolver, type ResolvedNode } from "./ref.resolver";

// Files without a spec have no fixed structure. These are the keys in them that
// have a meaning in OpenAPI or JSON Schema, and the parents of such keys.
const KEYWORD =
  /^(get|put|post|delete|options|head|patch|trace|query|default|[1-5](\d\d|XX)|components|paths|webhooks|schemas|responses|parameters|examples?|requestBody|requestBodies|headers|securitySchemes|links|callbacks|pathItems|definitions|securityDefinitions|\$defs|properties|patternProperties|additionalProperties|items|prefixItems|allOf|anyOf|oneOf|not|schema|content)$/;
const KEYWORD_PARENT =
  /^\/(paths|webhooks|properties|patternProperties|content)\//;

/**
 * Renames components, with every reference to them.
 */
export class RefRenameProvider implements vscode.RenameProvider {
  constructor(private readonly repository: RefRepository) {}

  async prepareRename(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken
  ): Promise<{ range: vscode.Range; placeholder: string }> {
    const { node, range } = await this.getComponentAt(
      document,
      position,
      token
    );
    return { range, placeholder: getName(node.pointer) };
  }

  async provideRenameEdits(
    document: vscode.TextDocument,
    position: vscode.Position,
    newName: string,
    token: vscode.CancellationToken
  ): Promise<vscode.WorkspaceEdit> {
    const { node } = await this.getComponentAt(document, position, token);
    const { file, pointer } = node;
    const edit = new vscode.WorkspaceEdit();
    const name = getName(pointer);

    if (newName === name) {
      return edit;
    }
    if (!VALID_NAME.test(newName)) {
      throw new Error(
        "A component name can only contain letters, digits, '.', '-' and '_'."
      );
    }
    if (file.has(`${getParent(pointer)}/${newName}`)) {
      throw new Error(`'${newName}' already exists.`);
    }

    edit.replace(
      file.uri,
      file.getNodeRange(pointer),
      file.formatKey(pointer, newName)
    );

    const target: RefTarget = { uri: file.uri, pointer };
    const resolver = new RefResolver((uri) => this.repository.load(uri));
    const skipped: vscode.Uri[] = [];

    for await (const source of this.repository.search(
      target.uri,
      token,
      (uri, content) => {
        if (
          content.includes(name) ||
          content.includes(encodeURIComponent(name))
        ) {
          skipped.push(uri);
        }
      }
    )) {
      for (const ref of source.getRefs()) {
        const segment = await resolver.findSegment(ref.target, target);
        if (segment >= 0) {
          edit.replace(
            source.uri,
            ref.range,
            source.formatRef(ref, segment, newName)
          );
        }
      }
    }

    if (token.isCancellationRequested) {
      throw new vscode.CancellationError();
    }

    if (skipped.length > 0) {
      const files = skipped.map((uri) => vscode.workspace.asRelativePath(uri));
      vscode.window.showWarningMessage(
        `References to '${name}' were not updated in files with syntax errors: ${files.join(", ")}`
      );
    }

    return edit;
  }

  /**
   * Gets the component at a position, from its key or from a reference to it.
   * @throws Error with the reason if there is nothing to rename.
   */
  private async getComponentAt(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken
  ): Promise<{ node: ResolvedNode; range: vscode.Range }> {
    const file = this.repository.getDocument(document);
    if (!file) {
      throw new Error("Fix the syntax errors in this file first.");
    }

    const ref = file.getRefAt(position);
    if (ref) {
      const node = await this.repository.resolve(ref.target);
      if (!node) {
        throw new Error("The target of this reference does not exist.");
      }
      if (!isComponent(node.file, node.pointer)) {
        throw new Error("Only components can be renamed.");
      }
      return { node, range: ref.range };
    }

    const pointer = file.getKeyAt(position);
    if (pointer === undefined || !isComponent(file, pointer)) {
      throw new Error("Only components can be renamed.");
    }

    // Any key could be a component in a file without a spec
    if (!isSpec(file)) {
      const target = { uri: file.uri, pointer };
      const references = await this.repository.findReferences(target, token);
      if (references.length === 0) {
        throw new Error(`Nothing refers to '${getName(pointer)}'.`);
      }
    }

    return { node: { file, pointer }, range: file.getNodeRange(pointer) };
  }
}

const isComponent = (file: RefFile, pointer: string): boolean => {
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
