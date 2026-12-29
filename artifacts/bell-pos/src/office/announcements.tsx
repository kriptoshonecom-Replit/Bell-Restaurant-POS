import { useEffect, useRef, useState, type FormEvent } from "react";
import { Megaphone, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  getListOfficeStoreAnnouncementsQueryKey,
  useCreateOfficeStoreAnnouncement,
  useDeleteOfficeStoreAnnouncement,
  useListOfficeStoreAnnouncements,
  useUpdateOfficeStoreAnnouncement,
} from "@workspace/api-client-react";
import type { EmployeeAnnouncement, EmployeeAnnouncementInput } from "@workspace/api-client-react";
import { errorText } from "@/session";

type Draft = EmployeeAnnouncementInput & { id?: string };
const emptyDraft = (): Draft => ({ title: "", message: "", placement: "left", active: true });
const formOf = (announcement: EmployeeAnnouncement): Draft => ({
  id: announcement.id,
  title: announcement.title,
  message: announcement.message,
  placement: announcement.placement,
  active: announcement.active,
});

export function AnnouncementManagement({ storeId, onDirtyChange }: {
  storeId: string;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const announcements = useListOfficeStoreAnnouncements(storeId, {
    query: { queryKey: getListOfficeStoreAnnouncementsQueryKey(storeId), gcTime: 0, refetchOnWindowFocus: false },
  });
  const create = useCreateOfficeStoreAnnouncement();
  const update = useUpdateOfficeStoreAnnouncement();
  const remove = useDeleteOfficeStoreAnnouncement();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const baseline = useRef<string | null>(null);
  const busy = create.isPending || update.isPending || remove.isPending;
  const dirty = Boolean(draft && JSON.stringify(draft) !== baseline.current);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const beginCreate = () => {
    const next = emptyDraft();
    baseline.current = JSON.stringify(next);
    setDraft(next);
    setError("");
    setNotice("");
  };
  const beginEdit = (announcement: EmployeeAnnouncement) => {
    const next = formOf(announcement);
    baseline.current = JSON.stringify(next);
    setDraft(next);
    setError("");
    setNotice("");
  };
  const closeForm = () => {
    baseline.current = null;
    setDraft(null);
    setError("");
    setNotice("");
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    setError("");
    setNotice("");
    const data: EmployeeAnnouncementInput = {
      title: draft.title.trim(),
      message: draft.message.trim(),
      placement: draft.placement,
      active: draft.active,
    };
    try {
      if (draft.id) await update.mutateAsync({ storeId, announcementId: draft.id, data });
      else await create.mutateAsync({ storeId, data });
      await announcements.refetch();
      closeForm();
      setNotice(draft.id ? "Announcement updated." : "Announcement created.");
    } catch (saveError) {
      setError(errorText(saveError));
    }
  };

  const deleteAnnouncement = async () => {
    if (!removeId) return;
    setError("");
    setNotice("");
    try {
      await remove.mutateAsync({ storeId, announcementId: removeId });
      await announcements.refetch();
      setRemoveId(null);
      setNotice("Announcement removed.");
    } catch (removeError) {
      setError(errorText(removeError));
    }
  };

  return <div className="announcement-management">
    <div className="announcement-management-head">
      <div><strong>Messages for employees</strong><span>Active messages appear before staff sign in on paired terminals.</span></div>
      {!draft && <button type="button" className="bo-btn primary" onClick={beginCreate}><Plus size={15} /> Add announcement</button>}
    </div>
    {announcements.isLoading && <p className="bo-was">Loading announcements…</p>}
    {announcements.isError && <p className="bo-error" role="alert">{errorText(announcements.error)}</p>}
    {!announcements.isLoading && !announcements.isError && announcements.data?.length === 0 && <p className="announcement-empty">No employee announcements yet.</p>}
    {error && <p className="bo-error" role="alert">{error}</p>}
    {announcements.data?.map((announcement) => <article className={`announcement-row${announcement.active ? "" : " inactive"}`} key={announcement.id}>
      <div className="announcement-row-icon"><Megaphone size={17} /></div>
      <div className="announcement-row-copy">
        <div className="announcement-row-title"><strong>{announcement.title}</strong><span className={announcement.active ? "announcement-status active" : "announcement-status"}>{announcement.active ? "Active" : "Paused"}</span></div>
        <p>{announcement.message}</p>
        <small>Displays on the {announcement.placement} side</small>
      </div>
      <div className="announcement-row-actions">
        <button type="button" className="bo-btn" disabled={busy} onClick={() => beginEdit(announcement)}><Pencil size={14} /> Edit</button>
        {removeId === announcement.id
          ? <span className="announcement-confirm"><span>Remove?</span><button type="button" className="bo-btn quiet danger" disabled={busy} onClick={() => void deleteAnnouncement()}>Yes, remove</button><button type="button" className="bo-btn quiet" disabled={busy} onClick={() => setRemoveId(null)}>Cancel</button></span>
          : <button type="button" className="bo-btn quiet danger" disabled={busy} onClick={() => setRemoveId(announcement.id)}><Trash2 size={14} /> Remove</button>}
      </div>
    </article>)}
    {draft && <form className="announcement-form" onSubmit={(event) => void save(event)}>
      <div className="announcement-form-head"><h3>{draft.id ? "Edit announcement" : "New announcement"}</h3><button type="button" className="bo-btn quiet" aria-label="Close announcement form" onClick={closeForm}><X size={15} /></button></div>
      <label>Title
        <input className="bo-input" maxLength={80} required value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
      </label>
      <label>Message
        <textarea className="bo-input" maxLength={500} rows={4} required value={draft.message} onChange={(event) => setDraft({ ...draft, message: event.target.value })} />
        <small className="announcement-character-count">{draft.message.length}/500</small>
      </label>
      <div className="announcement-form-options">
        <label>Show on
          <select className="bo-input" value={draft.placement} onChange={(event) => setDraft({ ...draft, placement: event.target.value as "left" | "right" })}>
            <option value="left">Left side</option>
            <option value="right">Right side</option>
          </select>
        </label>
        <label className="announcement-active-toggle"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.currentTarget.checked })} /> Show this message on terminals</label>
      </div>
      <div className="announcement-form-actions">
        <span role="status">{dirty ? "Unsaved announcement changes." : notice}</span>
        <button type="button" className="bo-btn quiet" onClick={closeForm}>Cancel</button>
        <button type="submit" className="bo-btn primary" disabled={busy || !draft.title.trim() || !draft.message.trim()}>{busy ? "Saving…" : "Save announcement"}</button>
      </div>
    </form>}
    {notice && !draft && <p className="announcement-notice" role="status">{notice}</p>}
  </div>;
}
