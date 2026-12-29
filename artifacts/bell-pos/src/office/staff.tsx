import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetOfficeStoreStaffQueryKey,
  useGetOfficeStoreStaff,
  useResetOfficeStaffPin,
} from "@workspace/api-client-react";
import { errorText } from "@/session";
import { StaffPinResetDialog, type ResettableStaff } from "@/staff-pin-reset";
import { Shell } from "./shell";
import type { PageProps } from "./index";

export function OfficeStaff(props: PageProps) {
  const queryClient = useQueryClient();
  const list = useGetOfficeStoreStaff(props.store.id, {
    query: { queryKey: getGetOfficeStoreStaffQueryKey(props.store.id), enabled: props.store.current, gcTime: 0 },
  });
  const resetPin = useResetOfficeStaffPin();
  const [selected, setSelected] = useState<ResettableStaff | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  if (!props.store.current) {
    const current = props.banners.flatMap((banner) => banner.stores).find((store) => store.current);
    return <Shell {...props} page="Staff">
      <header className="bo-head"><div><h1>Staff</h1></div></header>
      <section className="bo-panel bo-staff-note">
        <p>Staff accounts belong to the current Bell store. Choose that store to view and reset employee PINs.</p>
        {current && <button type="button" className="bo-btn primary" onClick={() => props.go("Staff", current.id)}>Open {current.name}</button>}
      </section>
    </Shell>;
  }

  const staff = list.data ?? [];
  return <Shell {...props} page="Staff">
    <header className="bo-head">
      <div><h1>Staff</h1><p>Current-store employees · PINs are never shown</p></div>
    </header>
    {message && <p className="bo-note" role="status">{message}</p>}
    {list.isError && <p className="bo-error" role="alert">{errorText(list.error)}</p>}
    <section className="bo-panel bo-staff-list" aria-label="Current-store staff">
      {!list.data ? <p className="muted">{list.isError ? "Staff could not be loaded." : "Loading staff…"}</p>
        : staff.length === 0 ? <p className="muted">No staff accounts yet.</p>
        : staff.map((person) => <div className="bo-staff-row" key={person.id}>
          <div>
            <strong>{person.name}</strong>
            <span>{person.isManager ? "Manager" : person.isKitchen ? "Kitchen Expediter" : "Staff"}{!person.active ? " · off" : ""}</span>
          </div>
          <button type="button" className="bo-btn" data-testid={`office-reset-staff-pin-${person.id}`} onClick={() => { setError(""); setSelected(person); }}>Reset PIN</button>
        </div>)}
    </section>
    {selected && <StaffPinResetDialog
      staff={selected}
      busy={resetPin.isPending}
      error={error}
      onClose={() => setSelected(null)}
      onReset={(pin) => resetPin.mutate(
        { storeId: props.store.id, staffId: selected.id, data: { pin } },
        {
          onSuccess: (result) => {
            setSelected(null);
            setError("");
            setMessage(result.message);
            void queryClient.invalidateQueries({ queryKey: getGetOfficeStoreStaffQueryKey(props.store.id) });
            props.refresh();
          },
          onError: (problem) => setError(errorText(problem)),
        },
      )}
    />}
  </Shell>;
}
