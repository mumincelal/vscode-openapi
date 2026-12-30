import type * as vscode from "vscode";
import { isSameTarget, type RefFile, type RefTarget } from "./ref.file";

/** A node that exists, with the file that contains it. */
export interface ResolvedNode {
  file: RefFile;
  pointer: string;
}

/**
 * Follows pointers through the $refs on their way, also into other files.
 * Loads each file once, so create a new resolver for each operation.
 */
export class RefResolver {
  private readonly files = new Map<string, Promise<RefFile | undefined>>();

  constructor(
    private readonly loadFile: (uri: vscode.Uri) => Promise<RefFile | undefined>
  ) {}

  /**
   * Finds the node of a target. A node that is a $ref itself is not followed.
   * @returns The node, or undefined if it does not exist.
   */
  async resolve(target: RefTarget): Promise<ResolvedNode | undefined> {
    return this.walk(target);
  }

  /**
   * Finds the last node that exists on the way to a target that does not.
   * @returns The node, and the segments of the pointer that are missing in it.
   */
  async findParent(
    target: RefTarget
  ): Promise<(ResolvedNode & { missing: string[] }) | undefined> {
    const segments = target.pointer.split("/").slice(1);

    for (let count = segments.length - 1; count >= 0; count--) {
      const pointer = segments
        .slice(0, count)
        .map((segment) => `/${segment}`)
        .join("");
      const node = await this.follow({ uri: target.uri, pointer });

      if (node) {
        return { ...node, missing: segments.slice(count) };
      }
    }

    return undefined;
  }

  /**
   * Finds the segment of a target's pointer that is the name of a node. It is
   * not always the last one, because the target can be inside of the node.
   * @returns The index of the segment, or -1 if the target does not use it.
   */
  async findSegment(target: RefTarget, node: RefTarget): Promise<number> {
    const segments = target.pointer.split("/").slice(1);

    if (isSameTarget(target, node)) {
      return segments.length - 1;
    }

    // Avoid loading files for a pointer that cannot match
    const name = node.pointer.slice(node.pointer.lastIndexOf("/") + 1);
    if (!segments.includes(name)) {
      return -1;
    }

    let found = -1;
    await this.walk(target, new Set(), ({ file, pointer }, index) => {
      if (isSameTarget({ uri: file.uri, pointer }, node)) {
        found = index;
      }
    });
    return found;
  }

  /** Finds the node of a target, and follows it as long as it is a $ref. */
  private async follow(target: RefTarget): Promise<ResolvedNode | undefined> {
    const followed = new Set<string>();
    let node = await this.walk(target);

    while (node) {
      const next = node.file.getRefOf(node.pointer);
      const key = `${node.file.uri}#${node.pointer}`;

      if (!next) {
        return node;
      }
      if (followed.has(key)) {
        return undefined;
      }

      followed.add(key);
      node = await this.walk(next);
    }

    return undefined;
  }

  /**
   * @param parents - The $refs that are being followed, to stop at a cycle.
   * @param visit - Called with the node of each segment.
   */
  private async walk(
    { uri, pointer }: RefTarget,
    parents: ReadonlySet<string> = new Set(),
    visit?: (node: ResolvedNode, index: number) => void
  ): Promise<ResolvedNode | undefined> {
    const file = await this.load(uri);
    let node = file && { file, pointer: "" };

    for (const [index, segment] of pointer.split("/").slice(1).entries()) {
      // A recursive schema can use the same $ref again for the next segment
      const followed = new Set(parents);

      while (node && !node.file.has(`${node.pointer}/${segment}`)) {
        const key = `${node.file.uri}#${node.pointer}`;
        const target = node.file.getRefOf(node.pointer);

        if (!target || followed.has(key)) {
          return undefined;
        }

        followed.add(key);
        node = await this.walk(target, followed);
      }

      if (!node) {
        return undefined;
      }

      node = { file: node.file, pointer: `${node.pointer}/${segment}` };
      visit?.(node, index);
    }

    return node;
  }

  private load(uri: vscode.Uri): Promise<RefFile | undefined> {
    const key = uri.toString();
    const file = this.files.get(key) ?? this.loadFile(uri);
    this.files.set(key, file);
    return file;
  }
}
