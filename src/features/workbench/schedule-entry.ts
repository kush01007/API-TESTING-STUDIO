/** Purpose: Opens one scoped scheduling form from saved Workbench resources. */

import { createContext } from "react";
import type { ScheduleTarget } from "@/features/workspace/schedule-data";

export const ScheduleEntryContext = createContext<((target: ScheduleTarget) => void) | undefined>(undefined);
