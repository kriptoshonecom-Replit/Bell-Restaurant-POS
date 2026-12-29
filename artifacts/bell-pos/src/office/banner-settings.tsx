// Values, look and permissions that every store in a banner starts from.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetBannerQueryKey, getGetBrandQueryKey, useGetBanner, useSaveBanner } from "@workspace/api-client-react";
import type { BannerChange, BannerSetup } from "@workspace/api-client-react";
import { problem, SETTINGS, type Locals, type SettingValue } from "@workspace/db/store-settings";
import { BrandEditor } from "@/brand";
import { errorText } from "@/session";
import { Shell, Switch } from "./shell";
import { Control } from "./store-settings";
import { ShiftDefaultsEditor } from "@/schedule-editor";
import type { PageProps } from "./index";

// Name, address and phone are each store's own.
const SHARED = SETTINGS.filter((def) => def.banner !== null);
const PERMISSIONS = [
  { key: "look", label: "Change colours and logo" },
  { key: "menu", label: "Change price and availability of banner menu items" },
  { key: "tax", label: "Change the sales tax rate" },
] as const;

export function BannerSettings(props: PageProps) {
  const id = props.banner.id;
  const banner = useGetBanner(id, { query: { queryKey: getGetBannerQueryKey(id), gcTime: 0, refetchOnWindowFocus: false } });
  return (
    <Shell {...props} page="BannerSettings">
      <header className="bo-head">
        <div>
          <h1>{props.banner.name} banner settings</h1>
          <p>Every store in this banner starts from these.</p>
        </div>
      </header>
      {banner.data ? <Form key={id} {...props} initial={banner.data} /> : <p className="muted">{banner.isError ? errorText(banner.error) : "Loading…"}</p>}
    </Shell>
  );
}

function Form({ banner, initial, refresh }: PageProps & { initial: BannerSetup }) {
  const queryClient = useQueryClient();
  const save = useSaveBanner();
  const [values, setValues] = useState(initial.settings as Locals);
  const [allow, setAllow] = useState(initial.allow);
  const [shiftDefaults, setShiftDefaults] = useState(initial.shiftDefaults);
  const [message, setMessage] = useState("");
  const send = (data: BannerChange) => save.mutate({ bannerId: banner.id, data }, {
    onSuccess: (result) => {
      setMessage(result.message);
      refresh();
      void queryClient.invalidateQueries({ queryKey: getGetBannerQueryKey(banner.id) });
      void queryClient.invalidateQueries({ queryKey: getGetBrandQueryKey() });
    },
    onError: (error) => setMessage(errorText(error)),
  });
  const invalid = SHARED.some((def) => def.id in values && problem(def, values[def.id]));
  const invalidShifts = Object.values(shiftDefaults).some((shift) => shift.from === shift.to);
  return (
    <div className="bo-secs">
      {message && <p className="bo-note" role="status" data-testid="banner-message">{message}</p>}
      <section className="bo-panel" aria-label="Store permissions">
        <div className="bo-sechead">
          <h2>Store permissions</h2>
          <p>Off means every store uses the banner's choice</p>
        </div>
        {PERMISSIONS.map(({ key, label }) => (
          <div key={key} className="bo-brow">
            <span>{label}</span>
            <Switch on={allow[key]} label={label} text={allow[key] ? "Allowed" : "Not allowed"} onChange={(on) => setAllow({ ...allow, [key]: on })} />
          </div>
        ))}
        <div className="bo-brow"><button type="button" className="bo-btn primary" data-testid="button-save-permissions" disabled={save.isPending} onClick={() => send({ allow })}>Save permissions</button></div>
      </section>
      <section className="bo-panel" aria-label="Banner values">
        <div className="bo-sechead">
          <h2>Settings for all stores</h2>
          <p>A store can set its own value in Store settings</p>
        </div>
        {SHARED.map((def) => (
          <div key={def.id} className="bo-brow">
            <span>{def.section} · {def.label}{def.help && <small> — {def.help}</small>}{def.id in values && problem(def, values[def.id]) && <small className="bo-error" role="alert"> {problem(def, values[def.id])}</small>}</span>
            <Control def={def} value={(values[def.id] ?? def.banner) as SettingValue} onChange={(value) => setValues({ ...values, [def.id]: value })} />
          </div>
        ))}
        <div className="bo-brow"><button type="button" className="bo-btn primary" data-testid="button-save-banner-values" disabled={save.isPending || invalid} onClick={() => send({ settings: values })}>Save settings</button></div>
      </section>
      <section className="bo-panel" aria-label="Banner look">
        <div className="bo-sechead">
          <h2>Customization</h2>
          <p>Logo and colours for every store</p>
        </div>
        <div style={{ padding: 16 }}>
          <BrandEditor initial={initial.brand} busy={save.isPending} onSave={(brand) => send({ brand })} />
        </div>
      </section>
      <section className="bo-panel" aria-label="Global shift defaults">
        <div className="bo-sechead">
          <h2>Global shift defaults</h2>
          <p>Shift times every store in this banner inherits</p>
        </div>
        <div className="banner-shift-editor">
          <ShiftDefaultsEditor value={shiftDefaults} onChange={setShiftDefaults} />
          {invalidShifts && <p className="bo-error" role="alert">Each shift needs different start and end times.</p>}
          <button type="button" className="bo-btn primary" data-testid="button-save-shift-defaults" disabled={save.isPending || invalidShifts} onClick={() => send({ shiftDefaults })}>
            Save shift defaults
          </button>
        </div>
      </section>
    </div>
  );
}
