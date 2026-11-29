import * as Sentry from "@sentry/node";

export interface HttpErrorResponse {
  method: string;
  path: string;
  route: string;
  statusCode: number;
  requestId: string;
  responseTimeMs: number;
}

export interface HttpSentryCaptureContext {
  level: "error";
  tags: Record<string, string>;
  contexts: Record<string, Record<string, unknown>>;
  fingerprint: string[];
}

interface SentryDependencies {
  isInitialized(): boolean;
  captureMessage(
    message: string,
    context: HttpSentryCaptureContext,
  ): string | undefined;
}

export interface HttpErrorReporter {
  observeError(request: object): void;
  reportResponse(
    request: object,
    response: HttpErrorResponse,
  ): string | undefined;
}

const defaultDependencies: SentryDependencies = {
  isInitialized: () => Sentry.isInitialized(),
  captureMessage: (message, context) => Sentry.captureMessage(message, context),
};

export function createHttpErrorReporter(
  sentry: SentryDependencies = defaultDependencies,
): HttpErrorReporter {
  const erroredRequests = new WeakSet<object>();

  return {
    observeError(request) {
      erroredRequests.add(request);
    },
    reportResponse(request, response) {
      if (
        response.statusCode < 500 ||
        erroredRequests.has(request) ||
        !sentry.isInitialized()
      ) {
        return undefined;
      }

      const message = `HTTP ${response.statusCode} response for ${response.method} ${response.route}`;
      try {
        return sentry.captureMessage(message, {
          level: "error",
          tags: {
            component: "server",
            operation: "http-request",
            service: "peridot-server",
            "http.method": response.method,
            "http.route": response.route,
            "http.status_code": String(response.statusCode),
          },
          contexts: {
            request: {
              method: response.method,
              path: response.path,
              route: response.route,
              statusCode: response.statusCode,
              requestId: response.requestId,
              responseTimeMs: response.responseTimeMs,
            },
          },
          fingerprint: [
            "http-server-error",
            response.method,
            response.route,
            String(response.statusCode),
          ],
        });
      } catch {
        return undefined;
      }
    },
  };
}
