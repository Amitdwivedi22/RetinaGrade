import type { Metadata } from "next";
import { AuthPage } from "@/components/auth/auth-page";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to your RetinaGrade research account, or explore the separate public demo.",
};

export default function LoginPage() {
  return <AuthPage mode="login" />;
}
