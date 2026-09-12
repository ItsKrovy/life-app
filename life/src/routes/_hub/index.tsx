import { createFileRoute } from "@tanstack/react-router";
import { HomeHub } from "@/components/shell/home-hub";

export const Route = createFileRoute("/_hub/")({
  component: HomePage,
});

function HomePage() {
  return <HomeHub />;
}
