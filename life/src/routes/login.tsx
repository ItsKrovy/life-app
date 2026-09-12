import { createFileRoute, isRedirect, redirect } from "@tanstack/react-router";
import { LoginForm } from "@/components/auth/login-form";
import { isNetworkFailure, readAuthStatus } from "@/lib/offline";
import { safeInternalPath } from "@/lib/safe-path";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>) => ({
    from: typeof search.from === "string" ? search.from : undefined,
  }),
  beforeLoad: async ({ search }) => {
    try {
      const status = await readAuthStatus();
      if (!status.enabled || status.authenticated) {
        const target = safeInternalPath(search.from) ?? "/";
        throw redirect({ href: target });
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
