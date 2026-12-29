/**
 * What the panel says when the API refuses a request (api-error-message.ts).
 *
 * Run: npx ts-node --project tsconfig.test.json --transpile-only lib/api-error-message.spec.ts
 */

import {
  FORBIDDEN_MESSAGE,
  NETWORK_READ_MESSAGE,
  NETWORK_WRITE_MESSAGE,
  TOO_MANY_REQUESTS_MESSAGE,
  apiErrorMessage,
  isApiAnswer,
  isLostAnswer,
  networkErrorMessage,
} from "./api-error-message";

let pass = 0;
let fail = 0;
function check(label: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}`, { actual, expected });
  }
}

console.log("role refusals in Spanish");
check("NestJS's 403 default", apiErrorMessage(403, "Forbidden resource", "x"), FORBIDDEN_MESSAGE);
check("the roles guard's own", apiErrorMessage(403, "This route is not open to your account", "x"), FORBIDDEN_MESSAGE);
check("a 403 with no message", apiErrorMessage(403, undefined, "API Error: 403 Forbidden"), FORBIDDEN_MESSAGE);
check("the message is Spanish", FORBIDDEN_MESSAGE.startsWith("No tienes permiso"), true);

console.log("the server's own messages are kept");
check(
  "a 403 the server explained",
  apiErrorMessage(403, "Solo la dirección del salón o un encargado pueden corregir el pago de una cita.", "x"),
  "Solo la dirección del salón o un encargado pueden corregir el pago de una cita.",
);
check("a validation failure, one sentence per field", apiErrorMessage(400, ["a is wrong", "b is wrong"], "x"), "a is wrong. b is wrong");
check("a 404's message", apiErrorMessage(404, "Cita no encontrada", "x"), "Cita no encontrada");
check("no message: the fallback", apiErrorMessage(500, undefined, "API Error: 500 Internal Server Error"), "API Error: 500 Internal Server Error");
check("'Forbidden resource' on another status is left alone", apiErrorMessage(400, "Forbidden resource", "x"), "Forbidden resource");

console.log("too many requests in Spanish");
check("the throttler's default", apiErrorMessage(429, "ThrottlerException: Too Many Requests", "x"), TOO_MANY_REQUESTS_MESSAGE);
check("a 429 with no message", apiErrorMessage(429, undefined, "API Error: 429"), TOO_MANY_REQUESTS_MESSAGE);
check(
  "a 429 the server explained",
  apiErrorMessage(429, "Ya te hemos enviado varios emails de confirmación en la última hora.", "x"),
  "Ya te hemos enviado varios emails de confirmación en la última hora.",
);

check("no connection while reading", networkErrorMessage(undefined), NETWORK_READ_MESSAGE);
check("nor with GET", networkErrorMessage("GET"), NETWORK_READ_MESSAGE);
check("a change that may have been saved is not called failed", networkErrorMessage("POST"), NETWORK_WRITE_MESSAGE);
check("no answer: it may have been done", isLostAnswer({ code: "NETWORK", status: 0 }), true);
check("a gateway that gave up: too", [502, 503, 504].map((status) => isLostAnswer({ status })), [true, true, true]);
check("an answer that says no: not", [400, 401, 409, 500].map((status) => isLostAnswer({ status })), [false, false, false, false]);
check("nothing at all: not", isLostAnswer(undefined), false);
check("a 503 the API wrote itself: not", isLostAnswer({ status: 503, answered: true }), false);
check(
  "the API's answers are told from a gateway's",
  [{ statusCode: 503, message: "No se ha podido iniciar el pago." }, { code: "X" }, {}, null, undefined, "x"].map(isApiAnswer),
  [true, true, false, false, false, false],
);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
