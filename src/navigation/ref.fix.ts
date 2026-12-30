import path from "node:path";
import YAML from "js-yaml";
import * as vscode from "vscode";
import {
  getName,
  isSpec,
  OPENAPI_COMPONENT,
  SWAGGER_COMPONENT,
  unescapeSegment,
  VALID_NAME
} from "./ref.component";
import type { Ref, RefFile } from "./ref.file";
import type { RefRepository } from "./ref.repository";
import { createStub, getKind, KIND_LABELS } from "./ref.stub";

/**
 * Offers to create the target of a broken $ref.
 */
export class RefFixProvider implements vscode.CodeActionProvider {
  constructor(private readonly repository: RefRepository) {}

  async provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    context: vscode.CodeActionContext
  ): Promise<vscode.CodeAction[]> {
    const file = this.repository.getDocument(document);
    if (!file) {
      return [];
    }

    const refAtCursor = file.getRefAt(range.start);
    const refs = new Map(
      file
        .getRefs()
        .filter(
          (ref) =>
            ref.range.intersection(range) || ref.start === refAtCursor?.start
        )
        .map((ref) => [`${ref.target.uri}#${ref.target.pointer}`, ref])
    );
    const actions: vscode.CodeAction[] = [];

    for (const ref of refs.values()) {
      const action = await this.createAction(file, ref);
      if (action) {
        action.diagnostics = context.diagnostics.filter((diagnostic) =>
          diagnostic.range.isEqual(ref.range)
        );
        actions.push(action);
      }
    }

    return actions;
  }

  private async createAction(
    source: RefFile,
    ref: Ref
  ): Promise<vscode.CodeAction | undefined> {
    // Names are only resolved in a spec, so they cannot be checked elsewhere
    if (
      (ref.isName && !isSpec(source)) ||
      (await this.repository.resolve(ref.target))
    ) {
      return undefined;
    }

    const parent = await this.repository.findParent(ref.target);
    return parent
      ? this.createComponent(source, ref, parent)
      : this.createFile(source, ref);
  }

  private createComponent(
    source: RefFile,
    ref: Ref,
    parent: { file: RefFile; pointer: string; missing: string[] }
  ): vscode.CodeAction | undefined {
    const { file, missing } = parent;
    const pointer = [parent.pointer, ...missing].join("/");

    if (!canCreate(file, pointer, missing)) {
      return undefined;
    }

    const kind = getKind(pointer, ref.pointer);
    const name = getName(pointer);
    const isSwagger = [source, file].some((item) => item.has("/swagger"));
    const stub = createStub(kind, name, isSwagger);
    const [key, ...children] = missing.map(unescapeSegment);
    const change =
      stub && file.createProperty(parent.pointer, key, nest(children, stub));

    if (!change) {
      return undefined;
    }

    const location =
      file.uri.toString() === source.uri.toString()
        ? ""
        : ` in '${vscode.workspace.asRelativePath(file.uri)}'`;
    const edit = new vscode.WorkspaceEdit();
    edit.set(file.uri, [change]);
    return createQuickFix(
      `Create ${KIND_LABELS[kind]} '${name}'${location}`,
      edit
    );
  }

  private async createFile(
    source: RefFile,
    { target: { uri, pointer }, pointer: refPointer }: Ref
  ): Promise<vscode.CodeAction | undefined> {
    const extension = path.extname(uri.path).toLowerCase();
    const segments = pointer.split("/").slice(1).map(unescapeSegment);

    // A file that exists has syntax errors here
    if (
      ![".json", ".yaml", ".yml"].includes(extension) ||
      segments.some(isIndex) ||
      (await exists(uri))
    ) {
      return undefined;
    }

    const name = pointer
      ? getName(pointer)
      : path.basename(uri.path, path.extname(uri.path));
    const stub = createStub(
      getKind(pointer, refPointer),
      name,
      source.has("/swagger")
    );
    if (!stub) {
      return undefined;
    }

    const value = nest(segments, stub);
    const content =
      extension === ".json"
        ? `${JSON.stringify(value, null, 2)}\n`
        : YAML.dump(value);

    const edit = new vscode.WorkspaceEdit();
    edit.createFile(uri, { contents: new TextEncoder().encode(content) });
    return createQuickFix(
      `Create file '${vscode.workspace.asRelativePath(uri)}'`,
      edit
    );
  }
}

const createQuickFix = (
  title: string,
  edit: vscode.WorkspaceEdit
): vscode.CodeAction => {
  const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
  action.edit = edit;
  return action;
};

/** Checks if a new node would be allowed at a pointer. */
const canCreate = (
  file: RefFile,
  pointer: string,
  missing: string[]
): boolean => {
  if (missing.some(isIndex)) {
    return false;
  }
  if (!isSpec(file)) {
    return true;
  }
  // Swagger 2.0 allows any name
  if (file.has("/swagger")) {
    return SWAGGER_COMPONENT.test(pointer);
  }

  const section = pointer.split("/")[2] ?? "";
  return (
    OPENAPI_COMPONENT.test(pointer) &&
    VALID_NAME.test(getName(pointer)) &&
    Object.hasOwn(KIND_LABELS, section) &&
    !(section === "pathItems" && file.getText("/openapi")?.startsWith("3.0"))
  );
};

const isIndex = (segment: string): boolean => /^\d*$/.test(segment);

const nest = (keys: string[], value: object): object =>
  keys.reduceRight<object>((child, key) => ({ [key]: child }), value);

const exists = async (uri: vscode.Uri): Promise<boolean> => {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
};
