import "./preferences";
import { createRoot } from "react-dom/client";
import { createRootRoute, createRoute, createRouter, createMemoryHistory, Outlet, RouterProvider, useRouterState } from "@tanstack/react-router";
import { AppFrame } from "@/components/shell/app-frame";
import { HomeHub } from "@/components/shell/home-hub";
import { Toaster } from "@/components/ui/sonner";
import { getModule } from "@/modules/registry";
import { edits, showDocuments } from "./store";
import "@/styles.css";

function ModulePage() {
  const path = useRouterState({ select: state => state.location.pathname });
  const [, id, ...segments] = path.split("/");
  const Page = getModule(id)?.Page;
  return Page ? <Page segments={segments.filter(Boolean)} /> : <HomeHub />;
}

function mount(initial: string, port: MessagePort) {
  const root = createRootRoute({
    component: () => <AppFrame privateWorkspace><Outlet /><Toaster /></AppFrame>,
    errorComponent: () => <p role="alert">Энэ хэсгийг нээж чадсангүй. Өөр хэсэг сонгоно уу.</p>,
  });
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/", component: HomeHub }),
    createRoute({ getParentRoute: () => root, path: "/$module", component: ModulePage }),
    createRoute({ getParentRoute: () => root, path: "/$module/$", component: ModulePage }),
  ]);
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [initial] }) });
  router.subscribe("onResolved", ({ toLocation }) => port.postMessage({ path: toLocation.pathname }));
  createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />);
}

if (window.parent !== window) {
  document.addEventListener("submit", event => event.preventDefault(), true);
  window.addEventListener("message", function connect(event) {
    if (event.source !== parent || event.data !== "life-private" || !event.ports[0]) return;
    window.removeEventListener("message", connect);
    const port = event.ports[0];
    let mounted = false;
    let version = 0;
    port.onmessage = ({ data }) => {
      if (data.request === "edits") { port.postMessage({ edits: edits(), version }); return; }
      if (!Array.isArray(data.rows) || data.version !== version) return;
      try {
        showDocuments(data.rows, () => port.postMessage({ changes: edits(), version: ++version }), data.draft);
        if (!mounted) mount(data.path, port);
        mounted = true;
        port.postMessage({ ready: true, version });
      } catch { port.postMessage({ failed: true }); }
    };
    port.postMessage({ connected: true });
  });
}
