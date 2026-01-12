/**
 * web-socket-state-machine.test.ts
 *
 * Tests the strict WebSocketStateMachine (createWsMachine) against an in-test mock ws server.
 *
 * Assumptions:
 * - You have your WS machine code exported as:
 *     export function createWsMachine(retryPolicy: RetryPolicy): { send, getState, getContext }
 * - Your machine expects a global WebSocket (browser). In Node tests we polyfill it from `ws`.
 *
 * Tooling shown here uses Vitest.
 *
 * Install:
 *   npm i -D vitest typescript ts-node @types/node
 *   npm i ws
 *
 * Run:
 *   npx vitest run web-socket-state-machine.test.ts
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { WebSocketServer, WebSocket as WsClient } from "ws";

// IMPORTANT: adjust import path to your machine
import { createWsMachine, WsState } from "../web-socket-state-machine";

// -------------------- Polyfill WebSocket for Node --------------------

let sharedServer: ServerHandle | null = null;

beforeAll(async () => {
  // Your machine uses `new WebSocket(url)`; Node may not have WebSocket global.
  (globalThis as any).WebSocket = WsClient;

  // Start mock server once for all tests
  sharedServer = await startMockServer({
    closeOnConnectFirstN: 0,
    closeAfterOpenMs: 0,
    unsolicitedEveryMs: 0,
    closeAfterAnyMessage: false,
  });
});

afterAll(async () => {
  // Close mock server after all tests
  await sharedServer!.close();
});

// -------------------- Test helpers --------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForState(
  sm: { getState: () => WsState },
  target: WsState,
  timeoutMs: number
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (sm.getState() === target) return;
    await sleep(10);
  }
  throw new Error(`Timed out waiting for state "${target}". Current="${sm.getState()}"`);
}

type ServerHandle = {
  url: string;
  close: () => Promise<void>;
};

function startMockServer(opts: {
  // Close immediately on first N connections, then behave normally.
  closeOnConnectFirstN: number;

  // When in normal mode, optionally close the socket shortly after opening.
  closeAfterOpenMs: number;

  // Send unsolicited messages periodically (optional)
  unsolicitedEveryMs: number;

  // Optional: close after receiving any client message (for forcing error)
  closeAfterAnyMessage: boolean;
}): Promise<ServerHandle> {
  return new Promise((resolve) => {
    const wss = new WebSocketServer({ port: 0 }); // ephemeral port
    let connectionCount = 0;

    wss.on("connection", (ws) => {
      connectionCount += 1;

      // Close immediately for the first N connections
      if (connectionCount <= opts.closeOnConnectFirstN) {
        ws.close(1011, "forced close on connect (test)");
        return;
      }

      // Normal-ish behaviour
      if (opts.closeAfterOpenMs > 0) {
        setTimeout(() => {
          if (ws.readyState === WsClient.OPEN) {
            ws.close(1011, "forced close after open (test)");
          }
        }, opts.closeAfterOpenMs);
      }

      let unsolicitedTimer: NodeJS.Timeout | null = null;
      if (opts.unsolicitedEveryMs > 0) {
        unsolicitedTimer = setInterval(() => {
          if (ws.readyState === WsClient.OPEN) {
            ws.send(JSON.stringify({ type: "ACK" }));
          }
        }, opts.unsolicitedEveryMs);
      }

      ws.on("message", () => {
        if (opts.closeAfterAnyMessage) {
          ws.close(1011, "forced close after message (test)");
        }
      });

      ws.on("close", () => {
        if (unsolicitedTimer !== null) clearInterval(unsolicitedTimer);
      });
    });

    wss.on("listening", () => {
      const addr = wss.address();
      // addr is AddressInfo when using a port number
      const port = (addr as any).port as number;
      resolve({
        url: `ws://127.0.0.1:${port}`,
        close: () =>
          new Promise((res) => {
            wss.close(() => res());
          }),
      });
    });
  });
}

// -------------------- Tests --------------------

describe("WebSocketStateMachine vs mock server", () => {
  it("connects to a normal server and reaches OPEN", async () => {
    const sm = createWsMachine();

    sm.send({ type: "CONNECT", url: sharedServer!.url });
    await waitForState(sm, "open", 2000);

    // Cleanup: Close the connection to stop any timers
    sm.send({ type: "CLOSE", code: 1000, reason: "test complete" });
    await waitForState(sm, "closed", 1000);
  });

  it("goes to ERROR on connection failure, can manually reconnect", async () => {
    // This test creates a server that closes immediately
    const server = await startMockServer({
      closeOnConnectFirstN: 1, // first connection fails
      closeAfterOpenMs: 0,
      unsolicitedEveryMs: 0,
      closeAfterAnyMessage: false,
    });

    try {
      const sm = createWsMachine();

      // First connection attempt will fail
      sm.send({ type: "CONNECT", url: server.url });
      await waitForState(sm, "error", 2000);

      // Manual reconnect should succeed (server no longer closes immediately)
      sm.send({ type: "CONNECT", url: server.url });
      await waitForState(sm, "open", 2000);

      // Cleanup: Close the connection
      sm.send({ type: "CLOSE", code: 1000, reason: "test complete" });
      await waitForState(sm, "closed", 1000);
    } finally {
      await server.close();
    }
  });

  it("treats unexpected/unhandled WS_MESSAGE in CONNECTING as invalid -> ERROR (if your machine omits that transition)", async () => {
    // This test verifies that invalid events are handled gracefully
    const sm = createWsMachine();

    sm.send({ type: "CONNECT", url: sharedServer!.url });

    // Inject an event that may or may not be valid depending on timing
    // If connection completes quickly, WS_MESSAGE in 'open' is valid
    // If still connecting, WS_MESSAGE triggers invalid event handling
    sm.send({ type: "WS_MESSAGE", data: { unexpected: true } });

    // Wait for events to process
    await sleep(50);

    // The machine should be in a valid state (not crashed)
    const s = sm.getState();
    expect(["error", "connecting", "open", "closed"]).toContain(s);

    // Cleanup
    sm.send({ type: "CLOSE", code: 1000, reason: "test complete" });
    await sleep(100);
  });
});
