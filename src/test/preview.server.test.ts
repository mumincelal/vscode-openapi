import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PreviewServer } from "../preview/preview.server";
import { activateExtension } from "./helpers";

suite("preview server", () => {
  let rootPath: string;
  const servers: PreviewServer[] = [];

  const createPreviewServer = (port?: number) => {
    const server = new PreviewServer("localhost", port);
    servers.push(server);
    return server;
  };

  suiteSetup(async () => {
    rootPath = (await activateExtension()).extensionPath;
  });

  teardown(() => {
    for (const server of servers.splice(0)) {
      server.stop();
    }
  });

  test("runs several servers at the same time", async () => {
    const first = createPreviewServer();
    const second = createPreviewServer();
    await Promise.all([
      first.initialize(rootPath),
      second.initialize(rootPath)
    ]);

    assert.notEqual(first.getUrl("a"), second.getUrl("a"));
    for (const server of [first, second]) {
      const response = await fetch(server.getUrl("some-hash"));
      assert.match(await response.text(), /some-hash/);
    }
  });

  test("starts once for concurrent calls", async () => {
    const server = createPreviewServer();
    await Promise.all([
      server.initialize(rootPath),
      server.initialize(rootPath)
    ]);
    const url = server.getUrl("a");
    await server.initialize(rootPath);

    assert.equal(server.getUrl("a"), url);
  });

  test("reports a busy port and can be retried", async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) =>
      blocker.listen(0, "localhost", resolve)
    );
    const { port } = blocker.address() as AddressInfo;
    const server = createPreviewServer(port);

    await assert.rejects(server.initialize(rootPath), /EADDRINUSE/);
    assert.throws(() => server.getUrl("a"), /not running/);

    await new Promise((resolve) => blocker.close(resolve));
    await server.initialize(rootPath);
    assert.equal(new URL(server.getUrl("a")).port, String(port));
  });
});
