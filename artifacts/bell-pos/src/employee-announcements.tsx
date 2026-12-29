import { Megaphone } from "lucide-react";
import type { EmployeeAnnouncementView } from "@workspace/api-client-react";

export function EmployeeAnnouncementColumn({ announcements, placement }: {
  announcements: EmployeeAnnouncementView[];
  placement: "left" | "right";
}) {
  const visible = announcements.filter((announcement) => announcement.placement === placement);
  if (!visible.length) return null;
  return <aside className={`employee-announcement-column ${placement}`} aria-label={`${placement} side employee announcements`}>
    {visible.map((announcement) => <article className="employee-announcement-card" key={announcement.id}>
      <div className="employee-announcement-label"><Megaphone size={15} /> Important message</div>
      <h2>{announcement.title}</h2>
      <p>{announcement.message}</p>
    </article>)}
  </aside>;
}
