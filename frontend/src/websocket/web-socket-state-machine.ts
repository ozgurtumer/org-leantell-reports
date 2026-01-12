/* Simplified WebSocket State Machine (TypeScript)
 * - Explicit states/events/transitions table
 * - No auto-retry logic (manual reconnection only)
 * - No optional chaining, no optional fields
 */

// -------------------- WS Machine Types --------------------

export type WsState =
  | "idle"
  | "connecting"
  | "open"
  | "closing"
  | "closed"
  | "error";

export type WsEvent =
  | { type: "CONNECT"; url: string }
  | { type: "CLOSE"; code: number; reason: string }
  | { type: "WS_OPEN" }
  | { type: "WS_MESSAGE"; data: unknown }
  | { type: "WS_ERROR"; error: unknown }
  | { type: "WS_CLOSED"; code: number; reason: string };

export type WsContext = {
  url: string;
  ws: WebSocket | null;
  lastError: unknown;
};

type Transition = {
  target: WsState;
  action: (ctx: WsContext, ev: WsEvent, send: (e: WsEvent) => void) => WsContext;
};

type Table = Record<WsState, Partial<Record<WsEvent["type"], Transition>>>;

// -------------------- Helpers --------------------

function attachWsHandlers(ws: WebSocket, send: (e: WsEvent) => void): void {
  ws.onopen = () => send({ type: "WS_OPEN" });
  ws.onmessage = (m) => send({ type: "WS_MESSAGE", data: m.data });
  ws.onerror = (e) => send({ type: "WS_ERROR", error: e });
  ws.onclose = (c) => send({ type: "WS_CLOSED", code: c.code, reason: c.reason });
}

function disconnect(ctx: WsContext): WsContext {
  ctx.ws?.close();

  return {
    url: ctx.url,
    ws: null,
    lastError: ctx.lastError,
  };
}

function safeClose(ws: WebSocket | null, code: number, reason: string): void {
  ws?.close(code, reason);
}

// -------------------- Strict Engine --------------------

function createStrictMachine(opts: {
  initialState: WsState;
  initialContext: WsContext;
  transitions: Table;
}): {
  send: (e: WsEvent) => void;
  getState: () => WsState;
  getContext: () => WsContext;
} {
  let state: WsState = opts.initialState;
  let ctx: WsContext = opts.initialContext;

  const getState = () => state;
  const getContext = () => structuredClone(ctx);

  const handleInvalidEvent = (from: WsState, event: WsEvent): void => {
    const invalidErr = { kind: "INVALID_EVENT", fromState: from, event };

    const nextCtx = disconnect({
      url: ctx.url,
      ws: ctx.ws,
      lastError: invalidErr,
    });

    ctx = nextCtx;
    state = "error";
  };

  const send = (event: WsEvent): void => {
    const t = opts.transitions[state][event.type];
    if (!t) {
      handleInvalidEvent(state, event);
      return;
    }

    ctx = t.action(ctx, event, send);
    state = t.target;
  };


  return { send, getState, getContext };
}

// -------------------- Factory --------------------

export function createWsMachine(): {
  send: (e: WsEvent) => void;
  getState: () => WsState;
  getContext: () => WsContext;
} {
  const initialContext: WsContext = {
    url: "",
    ws: null,
    lastError: null,
  };

  const transitions: Table = {
    idle: {
      CONNECT: {
        target: "connecting",
        action: (ctx, ev, send) => {
          const ws = new WebSocket(ev.url);
          attachWsHandlers(ws, send);

          return { url: ev.url, ws, lastError: null };
        },
      },
    },

    connecting: {
      WS_OPEN: {
        target: "open",
        action: (ctx, ev, _send) => {
          return { url: ctx.url, ws: ctx.ws, lastError: null };
        },
      },

      WS_ERROR: {
        target: "error",
        action: (ctx, ev, _send) => {
          return disconnect({ url: ctx.url, ws: ctx.ws, lastError: ev.error });
        },
      },

      WS_CLOSED: {
        target: "error",
        action: (ctx, ev, _send) => {
          const err = { kind: "CLOSED_WHILE_CONNECTING", code: ev.code, reason: ev.reason };
          return disconnect({ url: ctx.url, ws: ctx.ws, lastError: err });
        },
      },

      CLOSE: {
        target: "closing",
        action: (ctx, ev, _send) => {
          safeClose(ctx.ws, ev.code, ev.reason);
          return { url: ctx.url, ws: ctx.ws, lastError: ctx.lastError };
        },
      },
    },

    open: {
      WS_MESSAGE: {
        target: "open",
        action: (ctx, ev, _send) => {
          // No-op; consumer can observe messages by subscribing to ws.onmessage itself or by extending this machine.
          return ctx;
        },
      },

      WS_ERROR: {
        target: "error",
        action: (ctx, ev, _send) => {
          return disconnect({ url: ctx.url, ws: ctx.ws, lastError: ev.error });
        },
      },

      WS_CLOSED: {
        target: "error",
        action: (ctx, ev, _send) => {
          const err = { kind: "CLOSED_UNEXPECTEDLY", code: ev.code, reason: ev.reason };
          return disconnect({ url: ctx.url, ws: ctx.ws, lastError: err });
        },
      },

      CLOSE: {
        target: "closing",
        action: (ctx, ev, _send) => {
          safeClose(ctx.ws, ev.code, ev.reason);
          return { url: ctx.url, ws: ctx.ws, lastError: ctx.lastError };
        },
      },
    },

    closing: {
      WS_CLOSED: {
        target: "closed",
        action: (ctx, ev, _send) => {
          return disconnect({ url: ctx.url, ws: ctx.ws, lastError: ctx.lastError });
        },
      },

      WS_ERROR: {
        target: "error",
        action: (ctx, ev, _send) => {
          return disconnect({ url: ctx.url, ws: ctx.ws, lastError: ev.error });
        },
      },
    },

    closed: {
      CONNECT: {
        target: "connecting",
        action: (ctx, ev, send) => {
          const ws = new WebSocket(ev.url);
          attachWsHandlers(ws, send);
          return { url: ev.url, ws, lastError: null };
        },
      },

      CLOSE: {
        target: "closed",
        action: (ctx, ev, _send) => {
          // Explicit self-transition no-op
          return ctx;
        },
      },
    },

    error: {
      CONNECT: {
        target: "connecting",
        action: (ctx, ev, send) => {
          const disconnected = disconnect(ctx);
          const ws = new WebSocket(ev.url);
          attachWsHandlers(ws, send);
          return { url: ev.url, ws, lastError: null };
        },
      },

      CLOSE: {
        target: "closed",
        action: (ctx, ev, _send) => {
          const disconnected = disconnect(ctx);
          return { url: disconnected.url, ws: null, lastError: disconnected.lastError };
        },
      },
    },
  };

  return createStrictMachine({
    initialState: "idle",
    initialContext,
    transitions,
  });
}

// -------------------- Example usage --------------------
//
// const sm = createWsMachine();
//
// sm.send({ type: "CONNECT", url: "wss://example.com/socket" });
// sm.send({ type: "CLOSE", code: 1000, reason: "bye" });
