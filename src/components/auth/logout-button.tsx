"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { mutateAccount } from "@/lib/auth/client";

export function LogoutButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function logout() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await mutateAccount("/api/auth/logout", "POST", {});
      window.location.replace("/login");
    } catch {
      setError("Sign out failed. Please try again.");
      setPending(false);
    }
  }
  return <div className="max-w-xs"><Button variant="secondary" disabled={pending} onClick={logout}>{pending ? "Signing out…" : "Sign out"}</Button>{error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}</div>;
}
