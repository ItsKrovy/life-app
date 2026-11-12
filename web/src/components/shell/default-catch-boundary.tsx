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
  const errorMessage = error instanceof Error ? error.message : String(error);
  const moduleLoadFailed =
    /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css/i.test(errorMessage);
  const isRoot = useMatch({
    strict: false,
    select: (state) => state.id === rootRouteId,
  });

  console.error(error);

  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-4 text-center">
      {moduleLoadFailed ? (
        <div className="max-w-md space-y-2 px-4">
          <h1 className="text-xl font-semibold">This page couldn’t load</h1>
          <p className="text-sm text-muted-foreground">
            A required app file could not be loaded. Reload the app to try again with the latest version.
          </p>
        </div>
      ) : <ErrorComponent error={error} />}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            // A document reload also resets failed imports cached by the browser.
            if (moduleLoadFailed) window.location.reload();
            else void router.invalidate();
          }}
        >
          {moduleLoadFailed ? "Reload app" : "Try again"}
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
