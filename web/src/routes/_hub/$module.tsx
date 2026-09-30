import { Outlet, createFileRoute, notFound } from "@tanstack/react-router";
import { getModule } from "@/modules/registry";

export const Route = createFileRoute("/_hub/$module")({
  beforeLoad: ({ params }) => {
    if (!getModule(params.module)) throw notFound();
  },
  component: ModuleLayout,
});

function ModuleLayout() {
  return <Outlet />;
}
