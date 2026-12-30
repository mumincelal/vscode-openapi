import path from "node:path";
import YAML from "js-yaml";
import * as vscode from "vscode";
import { insertProperty } from "../utils/insert.util";
import {
  appendPointer,
  buildPositionIndex,
  createLocator,
  decodeRef,
  type PositionIndex
} from "../utils/position.util";

/** A node in a file. The pointer of the file itself is empty. */
export interface RefTarget {
  uri: vscode.Uri;
  pointer: string;
}

/** A reference in a file: a $ref, or a place that uses a component by name. */
export interface Ref {
  /** The JSON Pointer of the $ref, the security requirement or the mapping. */
  pointer: string;
  range: vscode.Range;
  target: RefTarget;
  /** The text without quotes, and where it is. */
  text: string;
  start: number;
  end: number;
  /** Whether the text is only the name of the component. */
  isName: boolean;
}

const REF_SUFFIX = "/$ref";
const MAPPING = /\/discriminator\/mapping\/[^/]+$/;
const SECURITY = /\/security\/\d+\/([^/]+)$/;
const FILE = /[#/\\]|\.(json|ya?ml)$/i;
const EXAMPLE = /\/examples?\//;

// Names that are not a string in YAML 1.1 without quotes
const YAML_BOOLEAN = /^(y|n|yes|no|on|off)$/i;

/**
 * A YAML or JSON file with the positions of its nodes and $refs.
 */
export class RefFile {
  private readonly positions: PositionIndex;
  private readonly locate: ReturnType<typeof createLocator>;

  /**
   * @throws YAMLException if the content cannot be parsed.
   */
  constructor(
    readonly uri: vscode.Uri,
    readonly content: string
  ) {
    this.positions = buildPositionIndex(content);
    this.locate = createLocator(content);
  }

  /**
   * Checks if a node exists. The pointer of the file itself always does.
   */
  has(pointer: string): boolean {
    return !pointer || this.positions.has(pointer);
  }

  /**
   * Checks if a node is a property, and not the file or an item of an array.
   */
  isProperty(pointer: string): boolean {
    const position = this.positions.get(pointer);
    return (
      position?.end !== undefined && position.value?.start !== position.start
    );
  }

  /**
   * Checks if the value of a node is an object.
   */
  isObject(pointer: string): boolean {
    return this.positions.get(pointer)?.mapping !== undefined;
  }

  /**
   * Gets the pointers of all objects, except for the file itself.
   */
  getObjects(): string[] {
    return [...this.positions]
      .filter(([, { mapping }]) => mapping)
      .map(([pointer]) => pointer);
  }

  /**
   * Gets every reference to a file, in the order of the document.
   */
  getRefs(): Ref[] {
    const refs: Ref[] = [];

    for (const [pointer, { start, end, value }] of this.positions) {
      const name = SECURITY.exec(pointer)?.[1];

      if (name && end !== undefined && !EXAMPLE.test(pointer)) {
        const parent = this.has("/swagger")
          ? "/securityDefinitions"
          : "/components/securitySchemes";
        const target = { uri: this.uri, pointer: `${parent}/${name}` };
        refs.push(this.createRef(pointer, target, name, start, end, true));
      } else if (value && pointer.endsWith(REF_SUFFIX)) {
        const target = parseRef(this.uri, value.text);
        if (target) {
          const { text, start, end } = value;
          refs.push(this.createRef(pointer, target, text, start, end, false));
        }
      } else if (value && MAPPING.test(pointer) && !EXAMPLE.test(pointer)) {
        const { text, start, end } = value;
        const isName = !FILE.test(text);
        const target = isName
          ? {
              uri: this.uri,
              pointer: appendPointer("/components/schemas", text)
            }
          : parseRef(this.uri, text);
        if (target) {
          refs.push(this.createRef(pointer, target, text, start, end, isName));
        }
      }
    }

    return refs;
  }

  /**
   * Gets the target of a node that is a $ref.
   */
  getRefOf(pointer: string): RefTarget | undefined {
    const text = this.positions.get(`${pointer}${REF_SUFFIX}`)?.value?.text;
    return text === undefined ? undefined : parseRef(this.uri, text);
  }

  /**
   * Finds the reference at a position. A $ref is also found on its key.
   */
  getRefAt(position: vscode.Position): Ref | undefined {
    return this.getRefs().find(
      ({ range }) =>
        range.contains(position) ||
        // Only the key and the quotes can be in front of the value
        (range.start.line === position.line &&
          position.isBefore(range.start) &&
          this.getKeyAt(position)?.endsWith(REF_SUFFIX))
    );
  }

  /**
   * Finds the property with its key at a position.
   * @returns The JSON Pointer of the property.
   */
  getKeyAt(position: vscode.Position): string | undefined {
    for (const [pointer, { line, start, end }] of this.positions) {
      if (
        line === position.line &&
        end !== undefined &&
        this.getRange(start, end).contains(position)
      ) {
        return pointer;
      }
    }

    return undefined;
  }

  /**
   * Gets the range of the key of a node, or the start of the file.
   */
  getNodeRange(pointer: string): vscode.Range {
    const position = this.positions.get(pointer);
    const start = position?.start ?? 0;
    return this.getRange(start, position?.end ?? start);
  }

  /**
   * Gets the value of a node, if it is a scalar.
   */
  getText(pointer: string): string | undefined {
    return this.positions.get(pointer)?.value?.text;
  }

  /**
   * Creates an edit that adds a property to an object.
   * @returns The edit, or undefined if the property cannot be added.
   */
  createProperty(
    parent: string,
    key: string,
    value: unknown
  ): vscode.TextEdit | undefined {
    const change = insertProperty(
      this.content,
      this.positions,
      parent,
      key,
      value,
      /\.json$/i.test(this.uri.path)
    );
    return (
      change &&
      vscode.TextEdit.replace(
        this.getRange(change.start, change.end),
        change.text
      )
    );
  }

  /**
   * Formats a new name for the key of a node, to replace the current key.
   */
  formatKey(pointer: string, name: string): string {
    return this.formatName(this.positions.get(pointer)?.start ?? 0, name);
  }

  /**
   * Formats the text of a reference with a new name in it.
   * @param ref - The reference to change.
   * @param segment - The index of the name in the pointer of the target.
   * @param name - The new name, which needs no escaping in a pointer.
   */
  formatRef(ref: Ref, segment: number, name: string): string {
    if (ref.isName) {
      return this.formatName(ref.start, name);
    }

    const [file, fragment = ""] = ref.text.split(/#(.*)/s);
    // Keeps the separators, so the segments are at the even indexes. The first
    // one is the empty text in front of the pointer.
    const parts = fragment.split(/(\/|%2F)/i);
    parts[(segment + 1) * 2] = name;
    const text = `${file}#${parts.join("")}`;

    // The source is different from the text if it contains escape sequences
    if (this.content.slice(ref.start, ref.end) === ref.text) {
      return text;
    }
    return this.content[ref.start - 1] === "'"
      ? text.replace(/'/g, "''")
      : JSON.stringify(text).slice(1, -1);
  }

  /** Adds quotes if the name would not be a string without them. */
  private formatName(start: number, name: string): string {
    const isQuoted = /["']/.test(this.content[start - 1] ?? "");
    return isQuoted || isYamlString(name) ? name : `"${name}"`;
  }

  private createRef(
    pointer: string,
    target: RefTarget,
    text: string,
    start: number,
    end: number,
    isName: boolean
  ): Ref {
    const range = this.getRange(start, end);
    return { pointer, range, target, text, start, end, isName };
  }

  private getRange(start: number, end: number): vscode.Range {
    const from = this.locate(start);
    const to = this.locate(end);
    return new vscode.Range(from.line, from.character, to.line, to.character);
  }
}

/**
 * Resolves the text of a $ref against the file that contains it.
 * @returns The target, or undefined if it is not a pointer into a file.
 */
export const parseRef = (
  source: vscode.Uri,
  text: string
): RefTarget | undefined => {
  const [file, fragment = ""] = text.split(/#(.*)/s);
  const pointer = decodeRef(fragment);

  // A scheme has at least two characters, unlike the drive letter of a path
  if (/^[a-z][a-z\d+.-]+:/i.test(file) || (pointer && pointer[0] !== "/")) {
    return undefined;
  }

  const filePath = decodeRef(file);
  let uri = source;
  if (/^([a-z]:)?[\\/]/i.test(filePath)) {
    uri = vscode.Uri.file(filePath);
  } else if (filePath) {
    uri = vscode.Uri.joinPath(source, "..", filePath);
  }

  return { uri, pointer: pointer === "/" ? "" : pointer };
};

/**
 * Gets the path from the folder of a file to another file.
 * @returns The path, or undefined if the files are on different drives.
 */
export const getRelativePath = (
  source: vscode.Uri,
  target: vscode.Uri
): string | undefined => {
  const getDrive = ({ path }: vscode.Uri) =>
    /^\/[a-z]:/i.exec(path)?.[0].toLowerCase();

  return source.scheme === target.scheme &&
    source.authority === target.authority &&
    getDrive(source) === getDrive(target)
    ? path.posix.relative(path.posix.dirname(source.path), target.path)
    : undefined;
};

/** Checks if two targets have the same pointer in the same file. */
export const isSameTarget = (a: RefTarget, b: RefTarget): boolean =>
  a.pointer === b.pointer && a.uri.toString() === b.uri.toString();

const isYamlString = (text: string): boolean => {
  try {
    return typeof YAML.load(text) === "string" && !YAML_BOOLEAN.test(text);
  } catch {
    return false;
  }
};
