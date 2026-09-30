import {
  ErrorComponent,
  type ErrorComponentProps,
  Link,
  rootRouteId,
  useMatch,
  useRouter,
} from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

export function DefaultCatchBoundary({ error }: ErrorComponentProps) {
  const router = useRouter();
  const isRoot = useMatch({
    strict: false,
    select: (state) => state.id === rootRouteId,
  });

  console.error(error);

  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-4 text-center">
      <ErrorComponent error={error} />
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            void router.invalidate();
          }}
        >
          Try again
        </Button>
        {isRoot ? (
          <Button asChild>
            <Link to="/">Home</Link>
          </Button>
        ) : (
          <Button
            variant="ghost"
            onClick={() => {
              window.history.back();
            }}
          >
            Go back
          </Button>
        )}
      </div>
    </div>
  );
}
