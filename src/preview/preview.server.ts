import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import SwaggerParser from "@apidevtools/swagger-parser";
import express from "express";
import { Server as SocketIoServer } from "socket.io";
import { BaseServer } from "../base/base.server";
import type { PreviewOptions } from "../config";
import { Logger } from "../logger";

const FILE_CONTENT: Record<string, any> = {};

export class PreviewServer extends BaseServer {
  private startup: Promise<void> | null = null;
  private readonly versions = new Map<string, number>();

  /**
   * @param host - The host to listen on.
   * @param port - The port to listen on. By default the OS picks a free one, so
   * several VS Code windows can run a preview at the same time.
   * @param getOptions - Gets the Swagger UI options for a new preview.
   */
  constructor(
    host: string,
    port = 0,
    private readonly getOptions?: () => PreviewOptions
  ) {
    super(host, port);
  }

  /**
   * Initializes the server. Concurrent calls share the same startup, and a
   * failed startup can be retried.
   * @returns A promise that resolves when the server is listening.
   */
  initialize(rootPath: string): Promise<void> {
    this.startup ??= this.start(rootPath).catch((error) => {
      this.stop();
      throw error;
    });

    return this.startup;
  }

  /**
   * Stops the server.
   */
  stop(): void {
    this.io?.disconnectSockets(true);
    super.stop();
    this.startup = null;
  }

  /**
   * Creates the HTTP and Socket.IO servers and starts listening.
   */
  private async start(rootPath: string): Promise<void> {
    const app = express();
    app.use(express.static(rootPath));
    app.use(
      "/node_modules",
      express.static(path.join(rootPath, "node_modules"))
    );
    app.use("/:fileHash", (req, res) => {
      const htmlContent = fs
        .readFileSync(path.join(rootPath, "index.html"))
        .toString("utf-8")
        .replace("%FILE_HASH%", req.params.fileHash);

      res.setHeader("Content-Type", "text/html");
      res.send(htmlContent);
    });

    this.server = createServer(app);
    this.io = new SocketIoServer(this.server);

    this.startSocketIo();
    await this.startServer();
  }

  /**
   * Updates the file content. If a newer update starts before this one is
   * bundled, this one is dropped.
   * @param filePath
   * @param fileHash
   * @param content
   * @return A promise that resolves when the update is complete.
   * @throws Error if the update fails.
   */
  async update(
    filePath: string,
    fileHash: string,
    content: any
  ): Promise<void> {
    const version = (this.versions.get(fileHash) ?? 0) + 1;
    this.versions.set(fileHash, version);

    try {
      const spec = await SwaggerParser.bundle(filePath, content, {});

      if (this.versions.get(fileHash) !== version) {
        return;
      }

      FILE_CONTENT[fileHash] = spec;
      this.io?.to(fileHash).emit("UPDATE", spec);
    } catch (error) {
      throw new Error(
        `Failed to load ${path.basename(filePath)}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Gets the URL for the specified file hash.
   * @param fileHash The hash of the file.
   * @returns The URL for the file.
   * @throws Error if the server is not listening.
   */
  getUrl(fileHash: string): string {
    const address = this.server?.address();

    if (!address || typeof address === "string") {
      throw new Error("Preview server is not running.");
    }

    return `http://${this.host}:${address.port}/${fileHash}`;
  }

  /**
   * Starts the server.
   * @returns A promise that resolves when the server is listening.
   */
  private startServer(): Promise<void> {
    const server = this.server;

    if (!server) {
      throw new Error("Server is not initialized.");
    }

    return new Promise((resolve, reject) => {
      server.on("error", (error) => {
        Logger.error(`Preview server error: ${error.message}`);
        reject(new Error(`Preview server failed: ${error.message}`));
      });

      server.listen(this.port, this.host, () => {
        this.isServerRunning = true;
        Logger.log(`Server running at ${this.getUrl("")}`);
        resolve();
      });
    });
  }

  /**
   * Starts the Socket.IO server and sets up event listeners.
   */
  private startSocketIo(): void {
    if (this.io) {
      this.io.on("connection", (socket) => {
        Logger.log("Client connected");

        socket.on("INITIALIZE", (data, fn) => {
          Logger.log("Received INITIALIZE event");

          const fileHash = data.fileHash;
          socket.join(fileHash);
          fn(FILE_CONTENT[fileHash], this.getOptions?.() ?? {});
        });

        socket.on("disconnect", () => {
          Logger.log("Client disconnected");
        });
      });
    } else {
      throw new Error("Socket.IO server is not initialized.");
    }
  }
}
