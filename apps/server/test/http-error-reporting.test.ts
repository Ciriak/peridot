import assert from "node:assert/strict";
import test from "node:test";
import {
  createHttpErrorReporter,
  type HttpErrorResponse,
  type HttpSentryCaptureContext,
} from "../src/http-error-reporting.js";

const response: HttpErrorResponse = {
  method: "GET",
  path: "/api/admin/download-clients",
  route: "/api/admin/download-clients",
  statusCode: 500,
  requestId: "req-500",
  responseTimeMs: 12.5,
};

test("handled HTTP 500 responses become grouped Sentry issues", () => {
  const captures: Array<{
    message: string;
    context: HttpSentryCaptureContext;
  }> = [];
  const reporter = createHttpErrorReporter({
    isInitialized: () => true,
    captureMessage: (message, context) => {
      captures.push({ message, context });
      return "http-event";
    },
  });

  const eventId = reporter.reportResponse({}, response);

  assert.equal(eventId, "http-event");
  assert.equal(captures.length, 1);
  assert.equal(
    captures[0]?.message,
    "HTTP 500 response for GET /api/admin/download-clients",
  );
  assert.deepEqual(captures[0]?.context.tags, {
    component: "server",
    operation: "http-request",
    service: "peridot-server",
    "http.method": "GET",
    "http.route": "/api/admin/download-clients",
    "http.status_code": "500",
  });
  assert.deepEqual(captures[0]?.context.contexts, {
    request: {
      method: "GET",
      path: "/api/admin/download-clients",
      route: "/api/admin/download-clients",
      statusCode: 500,
      requestId: "req-500",
      responseTimeMs: 12.5,
    },
  });
  assert.deepEqual(captures[0]?.context.fingerprint, [
    "http-server-error",
    "GET",
    "/api/admin/download-clients",
    "500",
  ]);
});

test("Fastify errors are not reported twice and non-server failures stay local", () => {
  let captures = 0;
  const reporter = createHttpErrorReporter({
    isInitialized: () => true,
    captureMessage: () => {
      captures += 1;
      return "unexpected";
    },
  });
  const thrownRequest = {};

  reporter.observeError(thrownRequest);
  assert.equal(reporter.reportResponse(thrownRequest, response), undefined);
  assert.equal(
    reporter.reportResponse({}, { ...response, statusCode: 404 }),
    undefined,
  );
  assert.equal(captures, 0);
});

test("HTTP reporting failures never alter the response path", () => {
  const reporter = createHttpErrorReporter({
    isInitialized: () => true,
    captureMessage: () => {
      throw new Error("Sentry unavailable");
    },
  });

  assert.equal(reporter.reportResponse({}, response), undefined);
});
