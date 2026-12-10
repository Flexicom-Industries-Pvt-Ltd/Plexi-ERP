import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "../secret-box";

describe("secret-box", () => {
  it("encrypts and decrypts secrets round-trip with random IVs", () => {
    const a = encryptSecret("MySmtpAppPass#2026");
    const b = encryptSecret("MySmtpAppPass#2026");

    expect(a.startsWith("enc:v1:")).toBe(true);
    expect(a).not.toBe(b);
    expect(a).not.toContain("MySmtpAppPass");
    expect(decryptSecret(a)).toBe("MySmtpAppPass#2026");
    expect(decryptSecret(b)).toBe("MySmtpAppPass#2026");
  });

  it("rejects tampered ciphertext safely and preserves plaintext fallback", () => {
    const encrypted = encryptSecret("Hostinger@123");
    const parts = encrypted.split(":");
    parts[4] = "00".repeat(parts[4].length / 2);
    expect(decryptSecret(parts.join(":"))).toBe("");
    expect(decryptSecret("plain-legacy-value")).toBe("plain-legacy-value");
  });
});
