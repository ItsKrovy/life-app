import { createFileRoute, isRedirect, redirect } from "@tanstack/react-router";
import { LoginForm } from "@/components/auth/login-form";
import { isNetworkFailure, readAuthStatus } from "@/lib/offline";
import { safeInternalPath } from "@/lib/safe-path";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): { from?: string; legacy?: 1 } => ({
    from: typeof search.from === "string" ? search.from : undefined,
    legacy: search.legacy === "1" || search.legacy === 1 ? 1 : undefined,
  }),
  beforeLoad: async ({ search }) => {
    try {
      const status = await readAuthStatus();
      if (!status.enabled || status.authenticated) {
        const target = safeInternalPath(search.from) ?? "/";
        throw redirect({ href: target });
      }
      if (status.securityV2 && (!search.legacy || status.requiresV2)) {
        const target = safeInternalPath(search.from);
        const suffix = target ? "?" + new URLSearchParams({ from: target }) : "";
        throw redirect({ href: "/api/security-v2/portal" + suffix, reloadDocument: true });
      }
    } catch (err) {
      if (isRedirect(err)) throw err;
      if (!isNetworkFailure(err)) throw err;
      // Offline and not previously signed in — stay on login.
    }
  },
  component: LoginPage,
});

function LoginPage() {
  const { from } = Route.useSearch();
  return <LoginForm from={from} />;
}
