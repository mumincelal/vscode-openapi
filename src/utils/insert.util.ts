import { isDeepStrictEqual } from "node:util";
import YAML from "js-yaml";
import {
  appendPointer,
  getValue,
  type NodePosition,
  type PositionIndex
} from "./position.util";

/** A replacement of a part of a text, as offsets. */
export interface TextChange {
  start: number;
  end: number;
  text: string;
}

const DEFAULT_INDENT = "  ";

/**
 * Adds a property to an object in a YAML or JSON document, after the existing
 * properties. The rest of the document keeps its formatting and comments.
 * @param content - The document content.
 * @param positions - The position index of the document.
 * @param parent - The JSON Pointer of the object.
 * @param key - The name of the property, which must not exist yet.
 * @param value - The value of the property.
 * @param isJson - Whether the document is a JSON file.
 * @returns The change, or undefined if the property cannot be added.
 */
export const insertProperty = (
  content: string,
  positions: PositionIndex,
  parent: string,
  key: string,
  value: unknown,
  isJson: boolean
): TextChange | undefined => {
  const property = { [key]: value };

  if (isBlank(content)) {
    if (parent) {
      return undefined;
    }
    const eol = getEol(content);
    const separator = content && !/[\r\n]$/.test(content) ? eol : "";
    const text = isJson
      ? `${JSON.stringify(property, null, 2)}\n`
      : YAML.dump(property);
    return {
      start: content.length,
      end: content.length,
      text: separator + text.replace(/\n/g, eol)
    };
  }

  const change = createChange(content, positions, parent, property, isJson);

  return change && isExpected(content, change, parent, key, value)
    ? change
    : undefined;
};

/** Checks if a document only has comments. */
export const isBlank = (content: string): boolean =>
  content.split(/\r\n|\r|\n/).every((line) => /^\s*(#|$)/.test(line));

const createChange = (
  content: string,
  positions: PositionIndex,
  parent: string,
  property: Record<string, unknown>,
  isJson: boolean
): TextChange | undefined => {
  const position = positions.get(parent);
  const mapping = parent ? position?.mapping : findRoot(content);
  const indent = getIndent(content, positions);

  if (!mapping) {
    // A key without a value, e.g. "schemas:"
    return position?.end !== undefined &&
      !position.value &&
      !isInFlow(content, positions, parent)
      ? insertBlock(content, position.start, undefined, property, indent)
      : undefined;
  }

  if (!mapping.isFlow) {
    const column = getLinePrefix(content, mapping.start).length;
    const end = findBlockEnd(content, mapping.start, column);
    return {
      start: end,
      end,
      text: formatBlock(content, property, " ".repeat(column), indent)
    };
  }

  const close = findFlowEnd(content, mapping.start);
  if (close === undefined) {
    return undefined;
  }

  const inner = content.slice(mapping.start + 1, close);
  if (!inner.trim()) {
    if (!isJson && position && !isInFlow(content, positions, parent)) {
      const range = { start: mapping.start, end: close + 1 };
      return insertBlock(content, position.start, range, property, indent);
    }

    const base = getLineIndent(content, close);
    const text = isJson
      ? formatJson(content, property, base, indent)
      : `{${formatFlow(property)}}`;
    return { start: mapping.start, end: close + 1, text };
  }

  const last = mapping.start + 1 + inner.trimEnd().length;
  const comma = content[last - 1] === "," ? "" : ",";

  if (/^\s*[\r\n]/.test(inner)) {
    // Every property has its own line
    const base = getLineIndent(content, last - 1);
    const text = isJson
      ? unwrap(
          formatJson(content, property, base.slice(indent.length), indent)
        ).trim()
      : formatFlow(property);
    return {
      start: last,
      end: last,
      text: `${comma}${getEol(content)}${base}${text}`
    };
  }

  const isSpaced = /[:,]\s/.test(inner);
  const text = isJson
    ? unwrap(formatJsonLine(property, isSpaced)).trim()
    : formatFlow(property);
  return {
    start: last,
    end: last,
    text: `${comma}${isSpaced ? " " : ""}${text}`
  };
};

/**
 * Creates a block that is indented below a key.
 * @param key - The offset of the key.
 * @param empty - The empty object to replace, if there is one.
 */
const insertBlock = (
  content: string,
  key: number,
  empty: { start: number; end: number } | undefined,
  property: Record<string, unknown>,
  indent: string
): TextChange => {
  const prefix = getLinePrefix(content, key).replace(/["']$/, "");
  const base = " ".repeat(prefix.length) + indent;
  const lineEnd = findLineEnd(content, key);

  return {
    start: empty ? content.slice(0, empty.start).trimEnd().length : lineEnd,
    end: empty?.end ?? lineEnd,
    text: formatBlock(content, property, base, indent)
  };
};

const formatBlock = (
  content: string,
  property: Record<string, unknown>,
  base: string,
  indent: string
): string => {
  const eol = getEol(content);
  return YAML.dump(property, { indent: indent.length, lineWidth: -1 })
    .trimEnd()
    .split("\n")
    .map((line) => `${eol}${line && base}${line}`)
    .join("");
};

const formatFlow = (property: Record<string, unknown>): string =>
  unwrap(YAML.dump(property, { flowLevel: 0, lineWidth: -1 }).trim());

const formatJson = (
  content: string,
  property: Record<string, unknown>,
  base: string,
  indent: string
): string =>
  /[\r\n]/.test(content.trim())
    ? JSON.stringify(property, null, indent)
        .split("\n")
        .map((line, index) => (index === 0 ? line : base + line))
        .join(getEol(content))
    : formatJsonLine(property, /[:,]\s/.test(content));

const formatJsonLine = (
  property: Record<string, unknown>,
  isSpaced: boolean
): string =>
  isSpaced
    ? JSON.stringify(property, null, 1).replace(/\n\s*/g, " ")
    : JSON.stringify(property);

const unwrap = (text: string): string => text.slice(1, -1);

/** Finds the object of the document itself. */
const findRoot = (content: string): NonNullable<NodePosition["mapping"]> => {
  let start = 0;

  // Skip comments, directives and the start of the document
  while (/^[ \t]*(#|%|---|[\r\n])/.test(content.slice(start, start + 200))) {
    start = skipLineBreak(content, findLineEnd(content, start));
  }

  start += getLineIndent(content, start).length;
  return { start, isFlow: content[start] === "{" };
};

/**
 * Finds the end of the last line of an object in block style. Comments behind
 * it can belong to the next node, so they are not included.
 */
const findBlockEnd = (
  content: string,
  start: number,
  column: number
): number => {
  let end = findLineEnd(content, start);

  for (let line = end; line < content.length; ) {
    const lineStart = skipLineBreak(content, line);
    const lineEnd = findLineEnd(content, lineStart);
    const text = content.slice(lineStart, lineEnd);
    const indent = text.search(/\S/);

    if (indent >= 0) {
      const isComment = text[indent] === "#";
      if ((indent < column && !isComment) || /^(---|\.\.\.)(\s|$)/.test(text)) {
        break;
      }
      if (indent > column || (indent === column && !isComment)) {
        end = lineEnd;
      }
    }

    line = lineEnd;
  }

  return end;
};

/** Finds the closing bracket of an object in flow style, or in JSON. */
const findFlowEnd = (content: string, start: number): number | undefined => {
  // Strings and comments can contain brackets. In plain text a quote or a
  // number sign has no meaning.
  const tokens =
    /(?<=[\s,:[{])(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^']|'')*'|#[^\r\n]*)|[[\]{}]/g;
  let depth = 0;
  tokens.lastIndex = start;

  for (let token = tokens.exec(content); token; token = tokens.exec(content)) {
    if ("[{".includes(token[0])) {
      depth++;
    } else if ("]}".includes(token[0]) && --depth === 0) {
      return token.index;
    }
  }

  return undefined;
};

/** Checks if a node is inside of an object in flow style. */
const isInFlow = (
  content: string,
  positions: PositionIndex,
  pointer: string
): boolean => {
  let current = pointer;

  while (current) {
    current = current.slice(0, current.lastIndexOf("/"));
    if (current && positions.get(current)?.mapping?.isFlow) {
      return true;
    }
  }

  return findRoot(content).isFlow;
};

/** Gets the indentation of one level. */
const getIndent = (content: string, positions: PositionIndex): string => {
  for (const [pointer, { start, end }] of positions) {
    if (/^\/[^/]+\/[^/]+$/.test(pointer) && end !== undefined) {
      const text = getLinePrefix(content, start);
      const [indent] = /^\s*/.exec(text) as RegExpExecArray;
      if (indent && /^["']?$/.test(text.slice(indent.length))) {
        const isRootIndented = content.trimStart()[0] === "{";
        return isRootIndented
          ? indent.slice(0, Math.ceil(indent.length / 2))
          : indent;
      }
    }
  }

  return DEFAULT_INDENT;
};

/** Checks that a change adds the property and nothing else. */
const isExpected = (
  content: string,
  { start, end, text }: TextChange,
  parent: string,
  key: string,
  value: unknown
): boolean => {
  try {
    const expected = YAML.load(content);
    let node = getValue(expected, parent);

    if (node === null) {
      node = {};
      const name = parent.slice(parent.lastIndexOf("/"));
      const owner = getValue(expected, parent.slice(0, -name.length));
      const [property] = Object.keys(owner as object).filter(
        (item) => appendPointer("", item) === name
      );
      (owner as Record<string, unknown>)[property] = node;
    }

    (node as Record<string, unknown>)[key] = value;
    return isDeepStrictEqual(
      YAML.load(content.slice(0, start) + text + content.slice(end)),
      expected
    );
  } catch {
    return false;
  }
};

const getEol = (content: string): string =>
  content.includes("\r\n") ? "\r\n" : "\n";

/** Gets the text of a line in front of an offset. */
const getLinePrefix = (content: string, offset: number): string => {
  let start = offset;
  while (start > 0 && !/[\r\n]/.test(content[start - 1])) {
    start--;
  }
  return content.slice(start, offset);
};

const getLineIndent = (content: string, offset: number): string => {
  const start = offset - getLinePrefix(content, offset).length;
  const line = content.slice(start, findLineEnd(content, start));
  return line.slice(0, line.length - line.trimStart().length);
};

const findLineEnd = (content: string, offset: number): number => {
  const length = content.slice(offset).search(/[\r\n]/);
  return length < 0 ? content.length : offset + length;
};

const skipLineBreak = (content: string, offset: number): number =>
  offset + (content.startsWith("\r\n", offset) ? 2 : 1);
