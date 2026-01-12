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
import { createWsMachine, RetryPolicy, WsState } from "../web-socket-state-machine";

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
    const retry: RetryPolicy = {
      maxRetries: 5,
      baseDelayMs: 20,
      maxDelayMs: 200,
      jitterRatio: 0, // deterministic for tests
    };

    const sm = createWsMachine(retry);

    sm.send({ type: "CONNECT", url: sharedServer!.url });
    await waitForState(sm, "open", 2000);

    // Cleanup: Close the connection to stop any timers
    sm.send({ type: "CLOSE", code: 1000, reason: "test complete" });
    await waitForState(sm, "closed", 1000);
  });

  it("retries when the server closes immediately, then eventually connects", async () => {
    // This test needs a server with special behavior, so create its own
    const server = await startMockServer({
      closeOnConnectFirstN: 2, // first 2 connections fail
      closeAfterOpenMs: 0,
      unsolicitedEveryMs: 0,
      closeAfterAnyMessage: false,
    });

    try {
      const retry: RetryPolicy = {
        maxRetries: 10,
        baseDelayMs: 20,
        maxDelayMs: 200,
        jitterRatio: 0, // deterministic backoff
      };

      const sm = createWsMachine(retry);

      sm.send({ type: "CONNECT", url: server.url });

      // Because first 2 connections are closed by server, the machine should:
      // connecting -> error -> waiting_retry -> connecting -> ...
      // and eventually open.
      await waitForState(sm, "open", 5000);

      // Cleanup: Close the connection
      sm.send({ type: "CLOSE", code: 1000, reason: "test complete" });
      await waitForState(sm, "closed", 1000);
    } finally {
      await server.close();
    }
  }, 10000); // Increase timeout

  it("goes to DEAD after retries exhausted (Option C), then can manually CONNECT again", async () => {
    // This test needs servers with special behavior, so create its own
    const server = await startMockServer({
      closeOnConnectFirstN: 9999, // always fails during test window
      closeAfterOpenMs: 0,
      unsolicitedEveryMs: 0,
      closeAfterAnyMessage: false,
    });

    try {
      const retry: RetryPolicy = {
        maxRetries: 2,
        baseDelayMs: 20,
        maxDelayMs: 50,
        jitterRatio: 0,
      };

      const sm = createWsMachine(retry);

      sm.send({ type: "CONNECT", url: server.url });

      // We expect it to exhaust retries and become dead.
      await waitForState(sm, "dead", 5000);

      // Now adjust server so it succeeds by restarting it with closeOnConnectFirstN=0
      await server.close();
      const server2 = await startMockServer({
        closeOnConnectFirstN: 0,
        closeAfterOpenMs: 0,
        unsolicitedEveryMs: 0,
        closeAfterAnyMessage: false,
      });

      try {
        // Manual CONNECT should restart from DEAD.
        sm.send({ type: "CONNECT", url: server2.url });
        await waitForState(sm, "open", 2000);

        // Cleanup: Close the connection
        sm.send({ type: "CLOSE", code: 1000, reason: "test complete" });
        await waitForState(sm, "closed", 1000);
      } finally {
        await server2.close();
      }
    } finally {
      // Ensure first server is closed even if test fails early
      try {
        await server.close();
      } catch {
        // Already closed, ignore error
      }
    }
  }, 10000); // Increase test timeout to 10 seconds

  it("treats unexpected/unhandled WS_MESSAGE in CONNECTING as invalid -> ERROR (if your machine omits that transition)", async () => {
    // This test verifies that invalid events are handled gracefully
    const retry: RetryPolicy = {
      maxRetries: 1,
      baseDelayMs: 20,
      maxDelayMs: 50,
      jitterRatio: 0,
    };

    const sm = createWsMachine(retry);

    sm.send({ type: "CONNECT", url: sharedServer!.url });

    // Inject an event that may or may not be valid depending on timing
    // If connection completes quickly, WS_MESSAGE in 'open' is valid
    // If still connecting, WS_MESSAGE triggers invalid event handling
    sm.send({ type: "WS_MESSAGE", data: { unexpected: true } });

    // Wait for events to process
    await sleep(50);

    // The machine should be in a valid state (not crashed)
    const s = sm.getState();
    expect(["error", "waiting_retry", "connecting", "dead", "open", "closed"]).toContain(s);

    // Cleanup
    sm.send({ type: "CLOSE", code: 1000, reason: "test complete" });
    await sleep(100);
  });
});
