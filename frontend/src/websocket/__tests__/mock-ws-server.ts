/**
 * Mock WebSocket Server for testing the strict WS state machine
 *
 * - Node.js + ws library
 * - Deterministic + configurable behaviour
 * - Can simulate:
 *   - normal open / close
 *   - message echo
 *   - server-side errors
 *   - forced disconnects
 *   - delayed responses
 *   - invalidate-style messages
 *
 * Usage:
 *   npm install ws
 *   ts-node mock-ws-server.ts
 */

import { WebSocketServer, WebSocket } from "ws";
import { randomUUID } from "crypto";

// -------------------- Server config --------------------

type ServerMode =
  | "normal"
  | "close_on_connect"
  | "error_after_message"
  | "invalidate_periodically";

const PORT = 8080;

// Change this to simulate different behaviours
const MODE: ServerMode = "normal";

// milliseconds
const INVALIDATE_INTERVAL_MS = 5_000;

// -------------------- Message types --------------------

type ClientMsg =
  | { type: "PING" }
  | { type: "ECHO"; payload: unknown }
  | { type: "CRASH" };

type ServerMsg =
  | { type: "ACK" }
  | { type: "ECHO"; payload: unknown }
  | { type: "INVALIDATE"; reason: string }
  | { type: "ERROR"; message: string };

// -------------------- Helpers --------------------

function send(ws: WebSocket, msg: ServerMsg) {
  ws.send(JSON.stringify(msg));
}

function parse(raw: WebSocket.RawData): ClientMsg | null {
  try {
    return JSON.parse(raw.toString());
  } catch {
    return null;
  }
}

// -------------------- Server --------------------

const wss = new WebSocketServer({ port: PORT });

console.log(`Mock WS server listening on ws://localhost:${PORT}`);
console.log(`Mode: ${MODE}`);

wss.on("connection", (ws, req) => {
  const id = randomUUID();
  console.log(`[${id}] client connected from ${req.socket.remoteAddress}`);

  if (MODE === "close_on_connect") {
    console.log(`[${id}] closing immediately`);
    ws.close(1011, "server forced close on connect");
    return;
  }

  let invalidateTimer: NodeJS.Timeout | null = null;

  if (MODE === "invalidate_periodically") {
    invalidateTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        console.log(`[${id}] sending INVALIDATE`);
        send(ws, { type: "INVALIDATE", reason: "periodic invalidate" });
      }
    }, INVALIDATE_INTERVAL_MS);
  }

  ws.on("message", (raw) => {
    const msg = parse(raw);
    if (!msg) {
      send(ws, { type: "ERROR", message: "invalid json" });
      return;
    }

    console.log(`[${id}] received`, msg);

    switch (msg.type) {
      case "PING":
        send(ws, { type: "ACK" });
        break;

      case "ECHO":
        send(ws, { type: "ECHO", payload: msg.payload });
        break;

      case "CRASH":
        console.log(`[${id}] simulating server crash`);
        ws.close(1011, "simulated server crash");
        break;

      default:
        send(ws, { type: "ERROR", message: "unknown message type" });
        break;
    }

    if (MODE === "error_after_message") {
      console.log(`[${id}] closing after message`);
      ws.close(1011, "error after message");
    }
  });

  ws.on("close", (code, reason) => {
    console.log(`[${id}] closed (${code}) ${reason.toString()}`);
    if (invalidateTimer !== null) {
      clearInterval(invalidateTimer);
    }
  });

  ws.on("error", (err) => {
    console.error(`[${id}] socket error`, err);
  });
});

// -------------------- Graceful shutdown --------------------

process.on("SIGINT", () => {
  console.log("Shutting down mock WS server");
  wss.close(() => process.exit(0));
});
