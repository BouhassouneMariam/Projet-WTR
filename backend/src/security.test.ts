import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, verifyPassword } from "./security.js";

test("password hashes use the interoperable PBKDF2-SHA256 format", async () => {
  const encoded = await hashPassword("correct-horse-battery", 10_000);
  assert.match(encoded, /^pbkdf2_sha256\$10000\$/);
  assert.equal(await verifyPassword(encoded, "correct-horse-battery"), true);
  assert.equal(await verifyPassword(encoded, "incorrect-password"), false);
});

test("password verification rejects malformed and unsafe hash parameters", async () => {
  assert.equal(await verifyPassword("", "password"), false);
  assert.equal(await verifyPassword("pbkdf2_sha256$1$invalid$invalid", "password"), false);
  assert.equal(await verifyPassword("pbkdf2_sha256$600000$invalid$invalid", "password"), false);
});

test("password verification accepts accounts migrated from the previous backend", async () => {
  const fixtureHash = "pbkdf2_sha256$600000$1GrL5T0F9gVEDAHkQ3NaVA$22dIBsFilsDeHHNavC9lgf8kfPAcnNPBfGR+Nr8/YF0";
  assert.equal(await verifyPassword(fixtureHash, "demo-commandes"), true);
});
