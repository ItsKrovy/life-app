import { createFileRoute } from "@tanstack/react-router";
import { HomeHub } from "@/components/shell/home-hub";

export const Route = createFileRoute("/_hub/")({
  head: () => ({ meta: [{ title: "Today · Life Daybook" }, { name: "description", content: "Your private daily briefing for spending, bills, fasting, and more." }] }),
  component: HomePage,
});

function HomePage() {
  return <HomeHub />;
}
