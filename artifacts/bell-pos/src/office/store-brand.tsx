import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetBrandQueryKey, getGetStoreBrandQueryKey, useGetStoreBrand, useSaveStoreBrand } from "@workspace/api-client-react";
import { BrandEditor } from "@/brand";
import { errorText } from "@/session";

/** A store's colours and logo. Saved on its own, apart from the inherited settings above. */
export function StoreBrand({ storeId }: { storeId: string }) {
  const queryClient = useQueryClient();
  const brand = useGetStoreBrand(storeId, { query: { queryKey: getGetStoreBrandQueryKey(storeId), gcTime: 0, refetchOnWindowFocus: false } });
  const save = useSaveStoreBrand();
  const [message, setMessage] = useState("");
  return (
    <section className="bo-panel" data-section="Customization" aria-label="Customization">
      <div className="bo-sechead">
        <h2>Customization</h2>
        <p>Colours and logo for this store's terminals and kitchen display</p>
      </div>
      <div style={{ padding: 16 }}>
        {message && <p role="status">{message}</p>}
        {brand.data ? (
          <>
          {brand.data.locked && <p className="muted">To let this store choose its own look, allow it in Banner settings.</p>}
          <BrandEditor initial={brand.data.own} inherited={brand.data.inherited} locked={brand.data.locked} busy={save.isPending} onSave={(data) => save.mutate({ storeId, data }, {
            onSuccess: (result) => { setMessage(result.message); void queryClient.invalidateQueries({ queryKey: getGetBrandQueryKey() }); },
            onError: (error) => setMessage(errorText(error)),
          })} />
          </>
        ) : (
          <p className="muted">{brand.isError ? errorText(brand.error) : "Loading…"}</p>
        )}
      </div>
    </section>
  );
}
