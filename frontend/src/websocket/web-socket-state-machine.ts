/* Strict WebSocket State Machine (TypeScript)
 * - Explicit states/events/transitions table
 * - Missing transition => ERROR + disconnect + schedule retry (jittered backoff)
 * - No optional chaining, no optional fields
 * - Strict required retry config
 * - Retry logic isolated
 */

export type RetryPolicy = {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number; // 0..1
};

export type RetryRuntime = {
  attempt: number; // attempts already made
  timerId: ReturnType<typeof setTimeout> | null;
};

export type Retry = {
  policy: RetryPolicy;
  runtime: RetryRuntime;
};

function clamp01(x: number): number {
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

export function jitteredBackoffMs(policy: RetryPolicy, attempt: number): number {
  const exp = policy.baseDelayMs * Math.pow(2, Math.max(0, attempt - 1));
  const cap = Math.min(policy.maxDelayMs, exp);

  const jr = clamp01(policy.jitterRatio);
  const fullJitter = Math.random() * cap;
  const noJitter = cap;

  return Math.round((1 - jr) * noJitter + jr * fullJitter);
}

export function clearRetryTimer(retry: Retry): Retry {
  const id = retry.runtime.timerId;
  if (id !== null) {
    clearTimeout(id);
  }
  return { policy: retry.policy, runtime: { attempt: retry.runtime.attempt, timerId: null } };
}

export function resetRetry(retry: Retry): Retry {
  const cleared = clearRetryTimer(retry);
  return { policy: cleared.policy, runtime: { attempt: 0, timerId: null } };
}

export function canRetry(retry: Retry): boolean {
  return retry.runtime.attempt < retry.policy.maxRetries;
}

export function scheduleRetry(retry: Retry, send: (e: WsEvent) => void): Retry {
  const cleared = clearRetryTimer(retry);

  const nextAttempt = cleared.runtime.attempt + 1;
  const delay = jitteredBackoffMs(cleared.policy, nextAttempt);

  const timerId = setTimeout(() => {
    send({ type: "RETRY_FIRED" });
  }, delay);

  return {
    policy: cleared.policy,
    runtime: { attempt: nextAttempt, timerId },
  };
}

// -------------------- WS Machine Types --------------------

export type WsState =
  | "idle"
  | "connecting"
  | "open"
  | "closing"
  | "closed"
  | "error"
  | "waiting_retry"
  | "dead";

export type WsEvent =
  | { type: "CONNECT"; url: string }
  | { type: "CLOSE"; code: number; reason: string }
  | { type: "WS_OPEN" }
  | { type: "WS_MESSAGE"; data: unknown }
  | { type: "WS_ERROR"; error: unknown }
  | { type: "WS_CLOSED"; code: number; reason: string }
  | { type: "SCHEDULE_RETRY" }
  | { type: "RETRY_FIRED" }
  | { type: "RETRIES_EXHAUSTED" };

export type WsContext = {
  url: string; // empty string allowed initially
  ws: WebSocket | null;
  retry: Retry;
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
  const retryCleared = clearRetryTimer(ctx.retry);

  const ws = ctx.ws;
  if (ws !== null) {
    ws.close();
  }

  return {
    url: ctx.url,
    ws: null,
    retry: retryCleared,
    lastError: ctx.lastError,
  };
}

function safeClose(ws: WebSocket | null, code: number, reason: string): void {
  if (ws !== null) {
    ws.close(code, reason);
  }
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

  const queue: WsEvent[] = [];
  let processing = false;

  const getState = () => state;
  const getContext = () => structuredClone(ctx);

  const handleInvalidEvent = (from: WsState, event: WsEvent): void => {
    const invalidErr = { kind: "INVALID_EVENT", fromState: from, event };

    const nextCtx = disconnect({
      url: ctx.url,
      ws: ctx.ws,
      retry: ctx.retry,
      lastError: invalidErr,
    });

    ctx = nextCtx;
    state = "error";

    // Strict policy: after invalid event, always schedule retry
    queue.push({ type: "SCHEDULE_RETRY" });
  };

  const step = (event: WsEvent): void => {
    const t = opts.transitions[state][event.type];
    if (!t) {
      handleInvalidEvent(state, event);
      return;
    }

    const prevState = state;
    const prevRetryAttempt = ctx.retry.runtime.attempt;
    ctx = t.action(ctx, event, send);

    // Special handling for SCHEDULE_RETRY in error state to determine target
    if (prevState === "error" && event.type === "SCHEDULE_RETRY" && t.target === "waiting_retry") {
      // Check if retry was actually scheduled (attempt counter increased)
      // If retry wasn't scheduled (exhausted), attempt counter stays the same
      if (ctx.retry.runtime.attempt === prevRetryAttempt) {
        // No retry scheduled, retries exhausted, stay in error
        state = "error";
        return;
      }
    }

    state = t.target;
  };

  const send = (event: WsEvent): void => {
    queue.push(event);
    if (processing) return;

    processing = true;
    try {
      while (queue.length) {
        const e = queue.shift() as WsEvent;
        step(e);
      }
    } finally {
      processing = false;
    }
  };

  return { send, getState, getContext };
}

// -------------------- Factory --------------------

export function createWsMachine(retryPolicy: RetryPolicy): {
  send: (e: WsEvent) => void;
  getState: () => WsState;
  getContext: () => WsContext;
} {
  const initialRetry: Retry = { policy: retryPolicy, runtime: { attempt: 0, timerId: null } };

  const placeholderWs: WebSocket | null = null;

  const initialContext: WsContext = {
    url: "",
    ws: placeholderWs,
    retry: initialRetry,
    lastError: null,
  };

  // We need the machine reference inside transition actions (to schedule timers via send()).
  // This is safe because actions receive `send` at runtime; no global mutation.
  const transitions: Table = {
    idle: {
      CONNECT: {
        target: "connecting",
        action: (ctx, ev, send) => {
          if (ev.type !== "CONNECT") return ctx;

          const r = resetRetry(ctx.retry);
          const ws = new WebSocket(ev.url);
          attachWsHandlers(ws, send);

          return { url: ev.url, ws, retry: r, lastError: null };
        },
      },
    },

    connecting: {
      WS_OPEN: {
        target: "open",
        action: (ctx, ev, _send) => {
          if (ev.type !== "WS_OPEN") return ctx;
          // Don't reset retry counter here - only reset after connection is proven stable
          // Otherwise, if server closes immediately after opening, counter never increments
          return { url: ctx.url, ws: ctx.ws, retry: ctx.retry, lastError: null };
        },
      },

      // Strict choice here: WS_MESSAGE while connecting is illegal by default.
      // If you want it allowed, add an explicit self-transition.

      WS_ERROR: {
        target: "error",
        action: (ctx, ev, send) => {
          if (ev.type !== "WS_ERROR") return ctx;
          const next = disconnect({ url: ctx.url, ws: ctx.ws, retry: ctx.retry, lastError: ev.error });
          send({ type: "SCHEDULE_RETRY" });
          return next;
        },
      },

      WS_CLOSED: {
        target: "error",
        action: (ctx, ev, send) => {
          if (ev.type !== "WS_CLOSED") return ctx;
          const err = { kind: "CLOSED_WHILE_CONNECTING", code: ev.code, reason: ev.reason };
          const next = disconnect({ url: ctx.url, ws: ctx.ws, retry: ctx.retry, lastError: err });
          send({ type: "SCHEDULE_RETRY" });
          return next;
        },
      },

      CLOSE: {
        target: "closing",
        action: (ctx, ev, _send) => {
          if (ev.type !== "CLOSE") return ctx;
          safeClose(ctx.ws, ev.code, ev.reason);
          return { url: ctx.url, ws: ctx.ws, retry: ctx.retry, lastError: ctx.lastError };
        },
      },
    },

    open: {
      WS_MESSAGE: {
        target: "open",
        action: (ctx, ev, _send) => {
          if (ev.type !== "WS_MESSAGE") return ctx;
          // No-op; consumer can observe messages by subscribing to ws.onmessage itself or by extending this machine.
          return ctx;
        },
      },

      WS_ERROR: {
        target: "error",
        action: (ctx, ev, send) => {
          if (ev.type !== "WS_ERROR") return ctx;
          const next = disconnect({ url: ctx.url, ws: ctx.ws, retry: ctx.retry, lastError: ev.error });
          send({ type: "SCHEDULE_RETRY" });
          return next;
        },
      },

      WS_CLOSED: {
        target: "error",
        action: (ctx, ev, send) => {
          if (ev.type !== "WS_CLOSED") return ctx;
          const err = { kind: "CLOSED_UNEXPECTEDLY", code: ev.code, reason: ev.reason };
          const next = disconnect({ url: ctx.url, ws: ctx.ws, retry: ctx.retry, lastError: err });
          send({ type: "SCHEDULE_RETRY" });
          return next;
        },
      },

      CLOSE: {
        target: "closing",
        action: (ctx, ev, _send) => {
          if (ev.type !== "CLOSE") return ctx;
          safeClose(ctx.ws, ev.code, ev.reason);
          return { url: ctx.url, ws: ctx.ws, retry: ctx.retry, lastError: ctx.lastError };
        },
      },
    },

    closing: {
      WS_CLOSED: {
        target: "closed",
        action: (ctx, ev, _send) => {
          if (ev.type !== "WS_CLOSED") return ctx;
          const next = disconnect({ url: ctx.url, ws: ctx.ws, retry: ctx.retry, lastError: ctx.lastError });
          return next;
        },
      },

      WS_ERROR: {
        target: "error",
        action: (ctx, ev, send) => {
          if (ev.type !== "WS_ERROR") return ctx;
          const next = disconnect({ url: ctx.url, ws: ctx.ws, retry: ctx.retry, lastError: ev.error });
          send({ type: "SCHEDULE_RETRY" });
          return next;
        },
      },
    },

    closed: {
      CONNECT: {
        target: "connecting",
        action: (ctx, ev, send) => {
          if (ev.type !== "CONNECT") return ctx;

          const r = resetRetry(ctx.retry);
          const ws = new WebSocket(ev.url);
          attachWsHandlers(ws, send);

          return { url: ev.url, ws, retry: r, lastError: null };
        },
      },

      CLOSE: {
        target: "closed",
        action: (ctx, ev, _send) => {
          if (ev.type !== "CLOSE") return ctx;
          // Explicit self-transition no-op
          return ctx;
        },
      },
    },

    error: {
      SCHEDULE_RETRY: {
        target: "waiting_retry",
        action: (ctx, ev, send) => {
          if (ev.type !== "SCHEDULE_RETRY") return ctx;

          if (!canRetry(ctx.retry)) {
            send({ type: "RETRIES_EXHAUSTED" });
            return ctx;
          }

          const updated = scheduleRetry(ctx.retry, send);
          return { url: ctx.url, ws: null, retry: updated, lastError: ctx.lastError };
        },
      },

      RETRIES_EXHAUSTED: {
        target: "dead",
        action: (ctx, ev, _send) => {
          if (ev.type !== "RETRIES_EXHAUSTED") return ctx;
          const cleared = clearRetryTimer(ctx.retry);
          return { url: ctx.url, ws: null, retry: cleared, lastError: ctx.lastError };
        },
      },

      CLOSE: {
        target: "closed",
        action: (ctx, ev, _send) => {
          if (ev.type !== "CLOSE") return ctx;
          const disconnected = disconnect(ctx);
          const r = resetRetry(disconnected.retry);
          return { url: disconnected.url, ws: null, retry: r, lastError: disconnected.lastError };
        },
      },

      CONNECT: {
        target: "connecting",
        action: (ctx, ev, send) => {
          if (ev.type !== "CONNECT") return ctx;

          const disconnected = disconnect(ctx);
          const r = resetRetry(disconnected.retry);

          const ws = new WebSocket(ev.url);
          attachWsHandlers(ws, send);

          return { url: ev.url, ws, retry: r, lastError: null };
        },
      },
    },

    waiting_retry: {
      RETRY_FIRED: {
        target: "connecting",
        action: (ctx, ev, send) => {
          if (ev.type !== "RETRY_FIRED") return ctx;

          const retryCleared = clearRetryTimer(ctx.retry);
          const ws = new WebSocket(ctx.url);
          attachWsHandlers(ws, send);

          return { url: ctx.url, ws, retry: retryCleared, lastError: ctx.lastError };
        },
      },

      CLOSE: {
        target: "closed",
        action: (ctx, ev, _send) => {
          if (ev.type !== "CLOSE") return ctx;

          const disconnected = disconnect(ctx);
          const r = resetRetry(disconnected.retry);
          return { url: disconnected.url, ws: null, retry: r, lastError: disconnected.lastError };
        },
      },
    },

    dead: {
      CONNECT: {
        target: "connecting",
        action: (ctx, ev, send) => {
          if (ev.type !== "CONNECT") return ctx;

          const disconnected = disconnect(ctx);
          const r = resetRetry(disconnected.retry);

          const ws = new WebSocket(ev.url);
          attachWsHandlers(ws, send);

          return { url: ev.url, ws, retry: r, lastError: null };
        },
      },

      CLOSE: {
        target: "closed",
        action: (ctx, ev, _send) => {
          if (ev.type !== "CLOSE") return ctx;
          const disconnected = disconnect(ctx);
          const r = resetRetry(disconnected.retry);
          return { url: disconnected.url, ws: null, retry: r, lastError: disconnected.lastError };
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
// const sm = createWsMachine({
//   maxRetries: 5,
//   baseDelayMs: 500,
//   maxDelayMs: 30000,
//   jitterRatio: 1.0,
// });
//
// sm.send({ type: "CONNECT", url: "wss://example.com/socket" });
// sm.send({ type: "CLOSE", code: 1000, reason: "bye" });
