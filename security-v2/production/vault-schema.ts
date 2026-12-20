// Render only. Deliberately has no database connection or execution mode.
import { vaultSchema } from "../shadow-store.ts";

if (process.argv.length !== 3) throw new Error("Expected the public deployment UUID");
process.stdout.write(vaultSchema(process.argv[2]));
