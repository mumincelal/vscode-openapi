import {
  COLLECTION_STYLE,
  EVENT_ALIAS,
  EVENT_DOCUMENT,
  EVENT_MAPPING,
  EVENT_POP,
  EVENT_SCALAR,
  EVENT_SEQUENCE,
  getScalarValue,
  parseEvents
} from "js-yaml";

/** Where a property or array item is in a document, as offsets. */
export interface NodePosition {
  /** The zero-based line. */
  line: number;
  /** Start of the key, or of the item in an array. */
  start: number;
  /** End of the key or item; undefined for arrays and objects in an array. */
  end?: number;
  /** The value, if it is a scalar. Quotes are not included. */
  value?: { text: string; start: number; end: number };
  /** The value, if it is an object. Flow style is the one with brackets. */
  mapping?: { start: number; isFlow: boolean };
}

/** Maps the JSON Pointer of each property and array item to its position. */
export type PositionIndex = Map<string, NodePosition>;

interface Frame {
  type: typeof EVENT_DOCUMENT | typeof EVENT_MAPPING | typeof EVENT_SEQUENCE;
  /** Undefined when the node cannot be addressed, e.g. inside a complex key. */
  pointer: string | undefined;
  /** Index of the next sequence item. */
  index: number;
  /** Key waiting for its value; null when that key is not a scalar. */
  key: string | null | undefined;
}

/**
 * Appends a segment to a JSON Pointer (RFC 6901).
 * @param pointer - The pointer of the parent node.
 * @param segment - The property name or array index.
 * @returns The pointer of the child node.
 */
export const appendPointer = (
  pointer: string,
  segment: string | number
): string =>
  `${pointer}/${String(segment).replace(/~/g, "~0").replace(/\//g, "~1")}`;

/**
 * Indexes every property and array item in a YAML or JSON document.
 * @param content - The document content.
 * @returns The position index.
 * @throws YAMLException if the content cannot be parsed.
 */
export const buildPositionIndex = (content: string): PositionIndex => {
  const positions: PositionIndex = new Map();
  const locate = createLocator(content);
  const frames: Frame[] = [];

  // Records the next node and returns its pointer, or undefined if the node is
  // a mapping key or cannot be addressed. Only scalars have a text.
  const visitNode = (start: number, end?: number, text?: string) => {
    const parent = frames.at(-1);

    if (!parent || parent.type === EVENT_DOCUMENT) {
      return "";
    }

    if (parent.pointer === undefined) {
      return undefined;
    }

    const value =
      text !== undefined && end !== undefined && start >= 0
        ? { text, start, end }
        : undefined;

    if (parent.type === EVENT_SEQUENCE) {
      const pointer = appendPointer(parent.pointer, parent.index++);
      if (start >= 0) {
        positions.set(pointer, { line: locate(start).line, start, end, value });
      }
      return pointer;
    }

    if (parent.key === undefined) {
      parent.key = text ?? null;
      if (value) {
        const pointer = appendPointer(parent.pointer, value.text);
        positions.set(pointer, { line: locate(start).line, start, end });
      }
      return undefined;
    }

    const key = parent.key;
    parent.key = undefined;
    if (key === null) {
      return undefined;
    }

    const pointer = appendPointer(parent.pointer, key);
    const position = positions.get(pointer);
    if (position && value) {
      position.value = value;
    }
    return pointer;
  };

  for (const event of parseEvents(content, {})) {
    switch (event.type) {
      case EVENT_DOCUMENT:
        frames.push({
          type: event.type,
          pointer: "",
          index: 0,
          key: undefined
        });
        break;
      case EVENT_MAPPING:
      case EVENT_SEQUENCE: {
        const pointer = visitNode(event.start);
        const position =
          pointer === undefined ? undefined : positions.get(pointer);
        if (position && event.type === EVENT_MAPPING) {
          position.mapping = {
            start: event.start,
            isFlow: event.style === COLLECTION_STYLE.FLOW
          };
        }
        frames.push({ type: event.type, pointer, index: 0, key: undefined });
        break;
      }
      case EVENT_SCALAR:
        visitNode(
          event.valueStart,
          event.valueEnd,
          getScalarValue(content, event)
        );
        break;
      case EVENT_ALIAS:
        visitNode(event.anchorStart);
        break;
      case EVENT_POP:
        frames.pop();
        break;
    }
  }

  return positions;
};

/**
 * Finds the nearest node with a known position: the node itself or an ancestor.
 * Nodes reached through a YAML alias have no position of their own, so they
 * resolve to the place where the alias is used.
 * @param positions - The position index.
 * @param pointer - The JSON Pointer of the node.
 * @returns The pointer of the nearest node, or undefined if there is none.
 */
export const findNearest = (
  positions: PositionIndex,
  pointer: string
): string | undefined => {
  let current = pointer;

  while (current && !positions.has(current)) {
    current = current.slice(0, current.lastIndexOf("/"));
  }

  return current || undefined;
};

/**
 * Finds the line of a node, falling back to its nearest known ancestor.
 * @param positions - The position index.
 * @param pointer - The JSON Pointer of the node.
 * @returns The zero-based line, or undefined if no ancestor is known.
 */
export const findLine = (
  positions: PositionIndex,
  pointer: string
): number | undefined => {
  const nearest = findNearest(positions, pointer);
  return nearest === undefined ? undefined : positions.get(nearest)?.line;
};

/**
 * Converts a pointer into the dereferenced document to a pointer into the
 * source, by following the local $refs on the way. A $ref to another file ends
 * the search, and the pointer of that $ref is returned.
 * @param positions - The position index of the source.
 * @param pointer - The JSON Pointer into the dereferenced document.
 * @returns The JSON Pointer into the source.
 */
export const resolvePointer = (
  positions: PositionIndex,
  pointer: string
): string => {
  const segments = pointer.split("/").slice(1);
  const visited = new Set<string>();
  let current = "";

  for (let i = 0; i <= segments.length; i++) {
    const isInSource = () =>
      i < segments.length && positions.has(`${current}/${segments[i]}`);

    while (!isInSource()) {
      const refPointer = `${current}/$ref`;
      const ref = positions.get(refPointer)?.value?.text;

      if (ref === undefined || visited.has(refPointer)) {
        break;
      }
      if (!ref.startsWith("#")) {
        return refPointer;
      }

      visited.add(refPointer);
      current = decodeRef(ref.slice(1));
    }

    if (i < segments.length) {
      current = `${current}/${segments[i]}`;
    }
  }

  return current;
};

/**
 * Gets the value of a node.
 * @param root - The parsed document.
 * @param pointer - The JSON Pointer of the node.
 * @returns The value, or undefined if the node does not exist.
 */
export const getValue = (root: unknown, pointer: string): unknown =>
  pointer
    .split("/")
    .slice(1)
    .reduce<unknown>((value, segment) => {
      const key = segment.replace(/~1/g, "/").replace(/~0/g, "~");
      return typeof value === "object" &&
        value !== null &&
        Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key]
        : undefined;
    }, root);

/**
 * Decodes a part of a $ref, which can be percent-encoded.
 */
export const decodeRef = (fragment: string): string => {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
};

/** A zero-based position in a document, like the one of VS Code. */
export interface TextPosition {
  line: number;
  character: number;
}

/**
 * Creates a function that converts offsets to positions, using the same line
 * breaks as VS Code (\n, \r\n and \r).
 * @param content - The document content.
 */
export const createLocator = (content: string) => {
  const lineStarts = [0];
  for (const match of content.matchAll(/\r\n|\r|\n/g)) {
    lineStarts.push(match.index + match[0].length);
  }

  return (offset: number): TextPosition => {
    let low = 0;
    let high = lineStarts.length - 1;

    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (lineStarts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }

    return { line: low, character: offset - lineStarts[low] };
  };
};
