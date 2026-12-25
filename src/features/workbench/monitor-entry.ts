/** Purpose: Opens Monitoring with a saved request selected for creation. */

import { createContext } from "react";

export const MonitorEntryContext = createContext<((request: { id: string; name: string }) => void) | undefined>(undefined);
