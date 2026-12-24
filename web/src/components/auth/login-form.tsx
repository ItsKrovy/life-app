import { useState, useTransition } from "react";
import { useNavigate } from "@tanstack/react-router";
import lifeMark from "@/assets/life.svg";
import steppe from "@/assets/steppe.jpg";
import { Loader2 } from "lucide-react";
import { APP_NAME } from "@/lib/brand";
import { login } from "@/lib/auth.functions";
import { rememberAuthStatus } from "@/lib/offline";
import { safeInternalPath } from "@/lib/safe-path";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import "./login.css";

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
        setError("Сүлжээгүй байна. Нэвтрэхийн тулд интернэтэд холбогдоно уу.");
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
        setError("Серверт холбогдож чадсангүй. Интернэт холболтоо шалгана уу.");
      }
    });
  };

  return (
    <div className="login-page">
      <aside className="login-visual">
        <div className="login-visual-brand">
          <span className="login-mark">
            <img src={lifeMark} alt="" width={38} height={38} />
          </span>
          Life
        </div>
        <div className="login-visual-copy">
          <p className="login-visual-eyebrow">Өдөр · Санхүү · Зорилго</p>
          <p className="login-visual-line">Өдөр тутмын амьдралаа нэг дороос төлөвлө.</p>
        </div>
        <div className="login-visual-meta">
          <span>Life 3.0</span>
          <span>Хувийн орон зай</span>
        </div>
      </aside>
      <main className="login-panel">
        <div className="login-panel-inner">
          <p className="login-eyebrow">{APP_NAME}</p>
          <h1>Тавтай морил</h1>
          <p className="login-lede">Үргэлжлүүлэхийн тулд нууц үгээ оруулна уу.</p>
          <form onSubmit={onSubmit} className="login-form">
            <div className="login-field">
              <Label htmlFor="password">Нууц үг</Label>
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
              <p id="login-error" role="alert" className="login-error">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" className="login-submit w-full" disabled={pending || !password}>
              {pending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Шалгаж байна…
                </>
              ) : (
                "Нээх"
              )}
            </Button>
          </form>
          <p className="login-note">Зөвхөн танд зориулсан хувийн орчин</p>
        </div>
      </main>
    </div>
  );
}
