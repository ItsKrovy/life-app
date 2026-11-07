import { useState, useTransition } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Layers, Loader2, LockKeyhole } from "lucide-react";
import { APP_NAME } from "@/lib/brand";
import { login } from "@/lib/auth.functions";
import { rememberAuthStatus } from "@/lib/offline";
import { safeInternalPath } from "@/lib/safe-path";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function LoginForm({ from }: { from?: string }) {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setError("You are offline. Connect to unlock.");
        return;
      }
      try {
        const res = await login({ data: { password } });
        if (res.ok) {
          rememberAuthStatus({ enabled: true, authenticated: true });
          const target = safeInternalPath(from);
          if (target) {
            await navigate({ href: target, replace: true });
          } else {
            await navigate({ to: "/", replace: true });
          }
        } else {
          setError(res.error);
        }
      } catch {
        setError("Could not reach the server. Check your connection.");
      }
    });
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-5 py-12">
      <div className="flex items-center gap-2.5 text-sm font-medium"><Layers className="size-4" />life.</div>
      <Card className="relative w-full max-w-sm [--card-spacing:--spacing(6)]">
        <CardHeader className="justify-items-center gap-3 text-center">
          <div className="mb-1 flex size-10 items-center justify-center rounded-lg border bg-muted">
            <LockKeyhole className="size-4" />
          </div>
          <CardTitle className="text-lg text-foreground">{APP_NAME}</CardTitle>
          <p className="text-xs text-muted-foreground">
            Enter the password to continue
          </p>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                disabled={pending}
                aria-invalid={!!error}
                aria-describedby={error ? "login-error" : undefined}
              />
            </div>
            {error && (
              <p id="login-error" role="alert" className="rounded-lg border border-[var(--danger)] bg-[var(--card-elevated)] px-3 py-2 text-xs text-[var(--danger)]">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" className="w-full" disabled={pending || !password}>
              {pending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Checking…
                </>
              ) : (
                "Unlock"
              )}
            </Button>
          </form>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">Your life. A little more intentional.</p>
    </div>
  );
}
