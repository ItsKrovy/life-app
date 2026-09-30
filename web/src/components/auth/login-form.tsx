import { useState, useTransition } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Lock, Loader2 } from "lucide-react";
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
    <div className="min-h-screen flex items-center justify-center bg-zinc-950 px-4">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 h-[420px] w-[720px] bg-emerald-500/8 blur-[100px] rounded-full" />
      </div>
      <Card className="relative w-full max-w-sm border-zinc-800 bg-zinc-900/80 backdrop-blur">
        <CardHeader className="text-center space-y-2">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center">
            <Lock className="h-5 w-5 text-emerald-400" />
          </div>
          <CardTitle className="text-lg text-zinc-100">{APP_NAME}</CardTitle>
          <p className="text-xs text-zinc-500">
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
              />
            </div>
            {error && (
              <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={pending || !password}>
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
    </div>
  );
}
