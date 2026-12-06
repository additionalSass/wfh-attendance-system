/* oxlint-disable react/only-export-components -- Domain components and their typed hooks share one module. */
import { createContext, useContext, useState } from "react";
const Context = createContext({
  employeeNumber: "",
  setEmployeeNumber: (_value: string) => {},
});
// Employee-number search is kept in memory so it does not enter URLs or browser history.
export function HrFilterProvider({ children }: { children: React.ReactNode }) {
  const [employeeNumber, setEmployeeNumber] = useState("");
  return (
    <Context.Provider value={{ employeeNumber, setEmployeeNumber }}>
      {children}
    </Context.Provider>
  );
}
export const useHrFilters = () => useContext(Context);
