import { createModuleStore } from "@/lib/module-store";
import {
  SALARY_LOGS_PATH,
  emptySalaryLogs,
  mergeSalaryLogs,
  validateSalaryLogs,
} from "./salary-logs";

export const salaryLogStore = createModuleStore({
  id: "salary-logs",
  title: "Цалингийн бүртгэл",
  blobPath: SALARY_LOGS_PATH,
  localKey: "life:salary-logs-v1",
  defaultValue: emptySalaryLogs,
  normalize: validateSalaryLogs,
  merge: mergeSalaryLogs,
});
