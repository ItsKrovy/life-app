import { type ReactNode, useEffect } from "react";
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
} from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";
import { DefaultCatchBoundary } from "@/components/shell/default-catch-boundary";
import { NotFound } from "@/components/shell/not-found";
import { Toaster } from "@/components/ui/sonner";
import { APP_NAME } from "@/lib/brand";
import { startOfflineRuntime } from "@/lib/offline";
import lifeMark from "@/assets/life.svg";
import appCss from "@/styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      { title: APP_NAME },
      {
        name: "description",
        content: "One place for daily spending, compound savings.",
      },
      { name: "application-name", content: APP_NAME },
      { name: "theme-color", content: "#0b1117", media: "(prefers-color-scheme: dark)" },
      { name: "theme-color", content: "#f1f3f5", media: "(prefers-color-scheme: light)" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      {
        name: "apple-mobile-web-app-status-bar-style",
        content: "black-translucent",
      },
      { name: "apple-mobile-web-app-title", content: APP_NAME },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/svg+xml", href: lifeMark },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/icons/icon-192.png" },
    ],
  }),
  errorComponent: DefaultCatchBoundary,
  notFoundComponent: () => <NotFound />,
  shellComponent: RootDocument,
  component: RootComponent,
});

function RootComponent() {
  useEffect(() => {
    startOfflineRuntime();
  }, []);
  return <Outlet />;
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html
      lang="mn"
      className="dark h-full antialiased"
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("life-v2-theme");document.documentElement.classList.toggle("dark",t!=="light");document.documentElement.classList.toggle("light",t==="light")}catch(e){}})()`,
          }}
        />
        <HeadContent />
      </head>
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground">
        {children}
        <Toaster />
        {import.meta.env.DEV &&
        import.meta.env.VITE_ROUTER_DEVTOOLS === "true" ? (
          <TanStackRouterDevtools position="bottom-right" />
        ) : null}
        <Scripts />
      </body>
    </html>
  );
}
