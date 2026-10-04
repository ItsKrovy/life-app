import { getSql } from "@/lib/db/client";
import { createLearningService } from "./service";
let service: ReturnType<typeof createLearningService> | null=null;
export function learningService() { return service ??= createLearningService(getSql()); }
