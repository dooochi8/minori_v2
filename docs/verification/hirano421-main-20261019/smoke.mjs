import assert from "node:assert/strict";
import * as fixture from "./fixture.mjs";

try {
  const correlation = await fixture.correlation();
  assert.equal(correlation.users, 4);
  assert.equal(correlation.organizations, 2);
  assert.equal(correlation.members, 4);
  assert.equal(correlation.aiRuns, 0);
  for (const [role, user] of [["owner", fixture.owner], ["admin", fixture.admin], ["member", fixture.member], ["outsider", fixture.outsider]]) {
    const response = await fixture.call("/api/auth/get-session", { cookie: user.cookie });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.id, user.id);
    console.log(JSON.stringify({ role, realSessionMatched: true }));
  }
  console.log(JSON.stringify({ correlation, migrations: fixture.audit.migrations, origin: fixture.origin, verificationDeliveries: fixture.audit.verificationDeliveries }));
} finally {
  await fixture.stop();
  console.log(JSON.stringify({ stoppedAt: fixture.audit.stoppedAt, listening: fixture.server.listening, externalFetchAttempts: fixture.audit.externalFetchAttempts }));
}
