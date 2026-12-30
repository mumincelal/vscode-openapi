import path from "node:path";
import YAML from "js-yaml";
import * as vscode from "vscode";
import { getValue } from "../utils/position.util";
import type { Ref, RefFile, RefTarget } from "./ref.file";
import type { RefRepository } from "./ref.repository";

const MAX_HOVER_LINES = 30;

// Where components are used by name, without a $ref
const USES_NAMES = /\b(security|discriminator)\b/;

/**
 * Provides navigation between $refs and their targets.
 */
export class RefProvider
  implements
    vscode.DefinitionProvider,
    vscode.HoverProvider,
    vscode.ReferenceProvider
{
  constructor(private readonly repository: RefRepository) {}

  async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<vscode.LocationLink[] | undefined> {
    const result = await this.resolveRefAt(document, position);

    if (!result) {
      return undefined;
    }

    const { ref, file, pointer } = result;
    return [
      {
        originSelectionRange: ref.range,
        targetUri: file.uri,
        targetRange: file.getNodeRange(pointer)
      }
    ];
  }

  async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<vscode.Hover | undefined> {
    const result = await this.resolveRefAt(document, position);

    if (!result) {
      return undefined;
    }

    const { ref, file, pointer } = result;
    return new vscode.Hover(describeNode(file, pointer), ref.range);
  }

  async provideReferences(
    document: vscode.TextDocument,
    position: vscode.Position,
    { includeDeclaration }: vscode.ReferenceContext,
    token: vscode.CancellationToken
  ): Promise<vscode.Location[] | undefined> {
    const target = this.getTargetAt(document, position);

    if (!target) {
      return undefined;
    }

    const locations = await this.repository.findReferences(target, token);

    if (includeDeclaration && locations.length > 0) {
      const node = await this.repository.resolve(target);
      if (node) {
        const { file, pointer } = node;
        locations.unshift(
          new vscode.Location(file.uri, file.getNodeRange(pointer))
        );
      }
    }

    return locations;
  }

  /**
   * Gets the target of the $ref at a position, or else the property there.
   */
  private getTargetAt(
    document: vscode.TextDocument,
    position: vscode.Position
  ): RefTarget | undefined {
    const file = this.repository.getDocument(document);
    const ref = file?.getRefAt(position);

    if (ref) {
      return ref.target;
    }

    const pointer = file?.getKeyAt(position);
    return pointer === undefined ? undefined : { uri: document.uri, pointer };
  }

  private async resolveRefAt(
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<{ ref: Ref; file: RefFile; pointer: string } | undefined> {
    // Runs on every hover, so avoid parsing if possible
    if (
      !document.lineAt(position).text.includes("$ref") &&
      !USES_NAMES.test(document.getText())
    ) {
      return undefined;
    }

    const ref = this.repository.getDocument(document)?.getRefAt(position);
    const node = ref && (await this.repository.resolve(ref.target));
    return ref && node ? { ref, ...node } : undefined;
  }
}

/**
 * Shows where a node is, and its content.
 */
export const describeNode = (
  file: RefFile,
  pointer: string
): vscode.MarkdownString => {
  const value = getValue(YAML.load(file.content), pointer);
  const isJson = path.extname(file.uri.fsPath).toLowerCase() === ".json";
  const lines = (isJson ? JSON.stringify(value, null, 2) : YAML.dump(value))
    .trimEnd()
    .split("\n");

  if (lines.length > MAX_HOVER_LINES) {
    lines.splice(MAX_HOVER_LINES, lines.length, "...");
  }

  const contents = new vscode.MarkdownString();
  contents.appendText(
    `${vscode.workspace.asRelativePath(file.uri)}${pointer && `#${pointer}`}`
  );
  contents.appendCodeblock(lines.join("\n"), isJson ? "json" : "yaml");

  return contents;
};
