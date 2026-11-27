import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

export function NotFound() {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        404
      </p>
      <h1 className="text-xl font-semibold tracking-tight text-foreground">
        Хуудас олдсонгүй
      </h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        Ийм хаягтай хуудас байхгүй байна.
      </p>
      <Button asChild>
        <Link to="/">Нүүр рүү буцах</Link>
      </Button>
    </div>
  );
}
