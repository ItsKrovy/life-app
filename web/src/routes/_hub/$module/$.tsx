import { createFileRoute } from "@tanstack/react-router";
import { getModule } from "@/modules/registry";

export const Route = createFileRoute("/_hub/$module/$")({
  component: ModuleSplatPage,
});

function ModuleSplatPage() {
  const { module, _splat } = Route.useParams();
  const mod = getModule(module);
  if (!mod) return null;
  const Page = mod.Page;
  const segments = _splat ? _splat.split("/").filter(Boolean) : [];
  return <Page segments={segments} />;
}
