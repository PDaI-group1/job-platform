// Password hashing with scrypt from node:crypto (no extra dependency).
// Stored format: scrypt$N$r$p$<salt base64url>$<hash base64url>, so the
// parameters can be raised later without breaking existing hashes.
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

const params = { N: 16384, r: 8, p: 1 };
const key_length = 64;
const salt_length = 16;

function derive(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFC"), salt, key_length, options, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export async function hash_password(password: string): Promise<string> {
  const salt = randomBytes(salt_length);
  const key = await derive(password, salt, params);
  return ["scrypt", params.N, params.r, params.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

export async function verify_password(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;

  const expected = Buffer.from(hash, "base64url");
  const key = await derive(password, Buffer.from(salt, "base64url"), {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// Checked when a login name is unknown, so that the response takes as long as
// for a wrong password and does not reveal which accounts exist.
let dummy_hash: Promise<string> | undefined;
export function get_dummy_hash(): Promise<string> {
  dummy_hash ??= hash_password(randomBytes(16).toString("hex"));
  return dummy_hash;
}
