import type { Metadata } from "next";
import { AuthPage } from "@/components/auth/auth-page";

export const metadata: Metadata = {
  title: "Create account",
  description: "Create a RetinaGrade research account. Fictional examples remain available in the separate public demo.",
};

export default function RegisterPage() {
  return <AuthPage mode="register" />;
}
