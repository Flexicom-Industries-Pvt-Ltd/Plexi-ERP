"use server";

import { signIn } from "@/auth";
import { AuthError } from "next-auth";

function resolveSafeRedirect(raw: FormDataEntryValue | null): string {
  if (typeof raw !== "string") return "/dashboard";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/dashboard";
  }
  if (trimmed.startsWith("/auth")) return "/dashboard";
  return trimmed;
}

export async function authenticate(
  prevState: string | undefined,
  formData: FormData
) {
  try {
    const redirectTo = resolveSafeRedirect(formData.get("callbackUrl"));
    await signIn("credentials", {
      email: formData.get("email"),
      password: formData.get("password"),
      redirectTo,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      switch (error.type) {
        case "CredentialsSignin":
          return "Invalid email or password.";
        default:
          return "Unable to sign in. Please try again.";
      }
    }
    throw error;
  }
}
