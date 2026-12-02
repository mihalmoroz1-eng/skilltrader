import { scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { ENV } from "./env";

const scrypt = promisify(scryptCallback);

export async function verifyAdminCredentials(email: string, password: string): Promise<boolean> {
  const expectedEmail = ENV.adminEmail.trim().toLowerCase();
  const suppliedEmail = email.trim().toLowerCase();
  const encoded = ENV.adminPasswordHash;
  if (!expectedEmail || !encoded || ENV.adminSessionSecret.length < 32 || suppliedEmail !== expectedEmail) return false;

  const [scheme, salt, expectedHex] = encoded.split("$");
  if (scheme !== "scrypt" || !salt || !expectedHex || !/^[a-f0-9]{128}$/i.test(expectedHex)) return false;

  try {
    const actual = (await scrypt(password, salt, 64)) as Buffer;
    const expected = Buffer.from(expectedHex, "hex");
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
