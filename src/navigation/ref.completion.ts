import path from "node:path";
import * as vscode from "vscode";
import { getCandidates } from "./ref.candidates";
import { getName, getParent, isSpec } from "./ref.component";
import { getRelativePath, parseRef, RefFile } from "./ref.file";
import { describeNode } from "./ref.provider";
import type { RefRepository } from "./ref.repository";
import { type ComponentKind, getKind } from "./ref.stub";

// A valid $ref, to parse documents while the real one is incomplete
const PLACEHOLDER = '"#/"';

/** The value of a $ref in a line, without quotes. */
interface RefValue {
  start: number;
  end: number;
  quote: string;
  isClosed: boolean;
}

class RefCompletionItem extends vscode.CompletionItem {
  constructor(
    name: string,
    description: string,
    readonly file: RefFile,
    readonly pointer: string
  ) {
    super({ label: name, description }, vscode.CompletionItemKind.Reference);
  }
}

/**
 * Suggests components for the value of a $ref.
 */
export class RefCompletionProvider
  implements vscode.CompletionItemProvider<RefCompletionItem>
{
  static readonly TRIGGERS = ['"', "'", " ", "#", "/", "."];

  constructor(private readonly repository: RefRepository) {}

  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken
  ): Promise<RefCompletionItem[] | undefined> {
    const line = document.lineAt(position).text;
    const isJson = document.languageId === "json";
    const value = findValue(line, position.character, isJson);
    const source = value && parseWithout(document, position.line, value);

    if (!value || !source) {
      return undefined;
    }

    const { file, pointer } = source;
    const typed = line.slice(value.start, position.character);
    const [typedFile, fragment] = typed.split(/#(.*)/s);
    // The $ref can replace a whole component here, which can be of any kind
    const isUnknown = !isSpec(file) && /^\/[^/]+\/\$ref$/.test(pointer);
    const kind = isUnknown ? undefined : getKind("", pointer);
    const items: RefCompletionItem[] = [];

    if (!typedFile) {
      const parent = getParent(pointer);
      items.push(
        ...getCandidates(file, kind, false)
          .filter((candidate) => candidate && candidate !== parent)
          .map((candidate) => createItem(file, candidate, ""))
      );
    }

    if (typedFile && fragment !== undefined) {
      items.push(...(await this.getFileItems(document.uri, typedFile, kind)));
    } else if (fragment === undefined) {
      const isDotted =
        typed.startsWith("./") ||
        file.getRefs().some(({ text }) => text.startsWith("./"));
      items.push(
        ...(await this.getNearbyItems(document.uri, kind, isDotted, token))
      );
    }

    const range = new vscode.Range(
      position.line,
      value.start,
      position.line,
      value.end
    );
    for (const [index, item] of items.entries()) {
      const text = item.filterText ?? "";
      item.range = range;
      item.sortText = String(index).padStart(6, "0");
      item.insertText = value.quote
        ? `${text}${value.isClosed ? "" : value.quote}`
        : `"${text}"`;
    }

    return items;
  }

  resolveCompletionItem(item: RefCompletionItem): RefCompletionItem {
    item.documentation = describeNode(item.file, item.pointer);
    return item;
  }

  /** Gets the components of a file that is already in the text. */
  private async getFileItems(
    source: vscode.Uri,
    typedFile: string,
    kind: ComponentKind | undefined
  ): Promise<RefCompletionItem[]> {
    const target = parseRef(source, typedFile);
    const file = target && (await this.repository.load(target.uri));

    return file
      ? getCandidates(file, kind, false)
          .filter((pointer) => pointer)
          .map((pointer) => createItem(file, pointer, typedFile))
      : [];
  }

  private async getNearbyItems(
    source: vscode.Uri,
    kind: ComponentKind | undefined,
    isDotted: boolean,
    token: vscode.CancellationToken
  ): Promise<RefCompletionItem[]> {
    const files = await this.repository.loadNearby(source, token);
    // Another spec is less likely to be meant than a file with components
    const sorted = [
      ...files.filter((file) => !isSpec(file)),
      ...files.filter(isSpec)
    ];

    return sorted.flatMap((file) => {
      const relativePath = encodePath(getRelativePath(source, file.uri) ?? "");
      const filePath =
        isDotted && !relativePath.startsWith("../")
          ? `./${relativePath}`
          : relativePath;
      return getCandidates(file, kind, true).map((pointer) =>
        createItem(file, pointer, filePath)
      );
    });
  }
}

/** @param filePath - The path in the $ref, or empty for the same file. */
const createItem = (
  file: RefFile,
  pointer: string,
  filePath: string
): RefCompletionItem => {
  const item = new RefCompletionItem(
    pointer
      ? getName(pointer)
      : path.posix.basename(file.uri.path, path.posix.extname(file.uri.path)),
    filePath && vscode.workspace.asRelativePath(file.uri),
    file,
    pointer
  );
  const text = `${filePath}${pointer && `#${encodePath(pointer)}`}`;
  item.detail = text;
  item.filterText = text;
  return item;
};

/** Finds the value of a $ref around a character of a line. */
const findValue = (
  line: string,
  character: number,
  isJson: boolean
): RefValue | undefined => {
  const match = [...line.matchAll(/(["']?)\$ref\1\s*:/g)]
    .filter(({ index, 0: text }) => index + text.length <= character)
    .at(-1);
  if (!match) {
    return undefined;
  }

  const colon = match.index + match[0].length;
  const spaces = /^\s*/.exec(line.slice(colon))?.[0].length ?? 0;
  const quote = /["']/.exec(line[colon + spaces] ?? "")?.[0] ?? "";
  // Without a value, the cursor can be between the spaces
  const offset = quote ? colon + spaces : Math.min(colon + spaces, character);
  // YAML needs a space behind the colon
  if (!quote && !isJson && offset === colon) {
    return undefined;
  }

  const start = offset + quote.length;
  const closing = quote ? line.indexOf(quote, start) : -1;
  const isClosed = closing >= 0;
  const end = isClosed
    ? closing
    : start + (/^[^\s,}\]]*/.exec(line.slice(start))?.[0].length ?? 0);

  return character >= start && character <= end
    ? { start, end, quote, isClosed }
    : undefined;
};

/**
 * Parses a document with a placeholder for the value of a $ref.
 * @returns The file and the JSON Pointer of the $ref.
 */
const parseWithout = (
  document: vscode.TextDocument,
  line: number,
  { start, end, quote, isClosed }: RefValue
): { file: RefFile; pointer: string } | undefined => {
  const content = document.getText();
  const lineStart = document.offsetAt(new vscode.Position(line, 0));
  const before = content.slice(0, lineStart + start - quote.length);
  const after = content.slice(lineStart + end + (isClosed ? 1 : 0));

  try {
    const file = new RefFile(document.uri, before + PLACEHOLDER + after);
    const ref = file.getRefs().find(({ start }) => start === before.length + 1);
    return ref && { file, pointer: ref.pointer };
  } catch {
    // Another part of the document is incomplete too
    return undefined;
  }
};

/** Encodes the segments of a path or pointer for a $ref. */
const encodePath = (value: string): string =>
  value
    .split("/")
    .map((segment) => encodeURIComponent(segment).replace(/'/g, "%27"))
    .join("/");
