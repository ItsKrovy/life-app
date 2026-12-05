import { validateSyntheticWeb } from "../../../security-v2/development/isolation";
export { matchesSyntheticRequest } from "../../../security-v2/development/isolation";

export function syntheticEnvironment() {
  return validateSyntheticWeb(process.env);
}
