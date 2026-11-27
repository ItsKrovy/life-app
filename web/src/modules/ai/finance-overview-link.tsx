import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";

export function FinanceOverviewLink() {
  return (
    <Link to="/$module/$" params={{ module: "ai", _splat: "finance-overview" }} className="btn secondary">
      <Sparkles size={16} aria-hidden="true" />AI санхүүгийн ерөнхий мэдээлэл
    </Link>
  );
}
