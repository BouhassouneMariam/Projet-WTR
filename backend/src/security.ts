import { randomBytes, pbkdf2, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const deriveKey = promisify(pbkdf2);
const iterations = 600_000;
const saltLength = 16;
const keyLength = 32;

export async function hashPassword(password: string, rounds = iterations) {
  const salt = randomBytes(saltLength);
  const key = await deriveKey(password, salt, rounds, keyLength, "sha256") as Buffer;
  return `pbkdf2_sha256$${rounds}$${salt.toString("base64").replace(/=+$/, "")}$${key.toString("base64").replace(/=+$/, "")}`;
}

export async function verifyPassword(encoded: string, password: string) {
  const [algorithm, roundsText, saltText, keyText] = encoded.split("$");
  const rounds = Number(roundsText);
  if (algorithm !== "pbkdf2_sha256" || !Number.isInteger(rounds) || rounds < 10_000 || rounds > 2_000_000 || !saltText || !keyText) return false;
  const salt = Buffer.from(saltText, "base64");
  const expected = Buffer.from(keyText, "base64");
  if (salt.length !== saltLength || expected.length !== keyLength) return false;
  const actual = await deriveKey(password, salt, rounds, expected.length, "sha256") as Buffer;
  return timingSafeEqual(actual, expected);
}
