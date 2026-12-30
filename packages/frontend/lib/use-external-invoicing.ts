import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import apiClient from "./api";
import { getCurrentUser } from "./utils";
import { isManager } from "./dashboard-nav";

/**
 * Whether the salon makes its invoices with another system («Facturo con
 * otro sistema», Ajustes fiscales): KiraRoom then issues none and the panel
 * offers none. From the same answer as the NIF warning (IssuerDataBanner),
 * for the owner and managers; false for staff and until it is read, as the
 * server refuses the invoice anyway.
 */
export function useExternalInvoicing(): boolean {
  const [manager, setManager] = useState(false);
  useEffect(() => {
    setManager(isManager(getCurrentUser()?.role ?? null));
  }, []);
  const status = useQuery({
    queryKey: ["invoices", "issuer-status"],
    queryFn: () => apiClient.getInvoiceIssuerStatus(),
    enabled: manager,
    staleTime: 60_000,
  });
  return status.data?.externalInvoicing === true;
}
