import {
  Outlet,
  createFileRoute,
  isRedirect,
  redirect,
} from "@tanstack/react-router";
import { AppFrame } from "@/components/shell/app-frame";
import { isNetworkFailure, readAuthStatus } from "@/lib/offline";

export const Route = createFileRoute("/_hub")({
  beforeLoad: async ({ location }) => {
    try {
      const status = await readAuthStatus();
      if (status.enabled && !status.authenticated) {
        throw redirect({
          to: "/login",
          search: {
            from: location.pathname === "/" ? undefined : location.pathname,
          },
        });
      }
    } catch (err) {
      if (isRedirect(err)) throw err;
      if (!isNetworkFailure(err)) throw err;
      // Offline / auth RPC failed — render the cached hub.
    }
  },
  component: HubLayout,
});

function HubLayout() {
  return (
    <AppFrame>
      <Outlet />
    </AppFrame>
  );
}
