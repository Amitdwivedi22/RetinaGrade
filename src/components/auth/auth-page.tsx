import { AuthForm } from "@/components/auth/auth-form";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import type { AuthMode } from "@/lib/auth-frontend";

export function AuthPage({ mode }: { mode: AuthMode }) {
  return (
    <Card className="landing-enter p-6 sm:p-8">
      <Badge tone="teal">Research prototype</Badge>
      <h1 className="mt-5 text-3xl font-semibold tracking-tight">{mode === "login" ? "Sign in" : "Create account"}</h1>
      <p className="mt-3 text-sm leading-6 text-muted">{mode === "login" ? "Sign in to your research account." : "A starting point for your research workspace."}</p>
      <p id="auth-availability" className="mt-5 rounded-lg border border-border bg-background p-3 text-xs leading-6 text-muted">Your account is separate from the public demo. AI screening and server image uploads are not connected.</p>
      <AuthForm key={mode} mode={mode} />
      <div className="mt-5 border-t border-border pt-5">
        <ButtonLink href="/demo/dashboard" variant="secondary" className="w-full">Explore demo<Icon name="arrow-right" /></ButtonLink>
        <p className="mt-2 text-center text-xs leading-5 text-muted">View the prototype without an account.</p>
      </div>
    </Card>
  );
}
