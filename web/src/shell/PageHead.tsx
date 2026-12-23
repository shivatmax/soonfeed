import type { ReactNode } from "react";
import { Link } from "react-router";
import { Icon } from "@/ui";

/** The top of every screen: its name, one line about it, and its main button. */
export function PageHead({ title, lead, back, children, className = "" }: { title: ReactNode; lead?: ReactNode; /** Where this came from, one step up. */ back?: { to: string; label: string }; children?: ReactNode; className?: string }) {
  return (
    <header className={`head ${className}`}>
      <div className="head-words">
        {back && <Link className="head-back" to={back.to}><Icon name="back" size={18} />{back.label}</Link>}
        <h1>{title}</h1>
        {lead && <div className="head-lead">{lead}</div>}
      </div>
      {children && <div className="head-acts">{children}</div>}
    </header>
  );
}
