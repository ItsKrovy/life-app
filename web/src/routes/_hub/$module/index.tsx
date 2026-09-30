import { createFileRoute } from "@tanstack/react-router";
import { getModule } from "@/modules/registry";

export const Route = createFileRoute("/_hub/$module/")({
  component: ModuleIndexPage,
});

function ModuleIndexPage() {
  const { module } = Route.useParams();
  const mod = getModule(module);
  if (!mod) return null;
  const Page = mod.Page;
  return <Page segments={[]} />;
}
