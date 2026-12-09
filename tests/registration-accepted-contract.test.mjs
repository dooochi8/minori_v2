import assert from "node:assert/strict";
import test from "node:test";

import { isRegistrationAcceptedResponse } from "../packages/contracts/dist/index.js";

const base = { status: "verification_required", resendAvailable: true, message: "受付" };

test("registration acceptance accepts every delivery channel the API can return", () => {
  for (const emailDelivery of ["unavailable", "test-only", "email"]) {
    assert.equal(isRegistrationAcceptedResponse({ ...base, emailDelivery }), true, emailDelivery);
  }
});

test("registration acceptance rejects unknown delivery channels", () => {
  for (const emailDelivery of [undefined, "Email", "resend", "sent"]) {
    assert.equal(isRegistrationAcceptedResponse({ ...base, emailDelivery }), false, String(emailDelivery));
  }
});
