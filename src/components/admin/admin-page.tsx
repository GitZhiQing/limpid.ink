"use client";

/* Settings pieces on white paper (plan 10, 2026-12-14): no cards. A section is a small heading and a
   hairline; a form row keeps the explanation on the left and the control on the right; filters are the
   same segmented buttons as the rest of the admin. */

/** A page's heading: the title, an optional line under it, and its buttons. */
export function PageHeading({ title, summary, children }: { title: string; summary?: React.ReactNode; children?: React.ReactNode }) {
  return <header className="lk-page-head lk-settings-head">
    <div><h1>{title}</h1>{summary && <p className="lk-page-summary">{summary}</p>}</div>
    {children && <div className="lk-page-actions">{children}</div>}
  </header>;
}

/** A row of filters, a search box or a count above a table. */
export function Toolbar({ children, label }: { children: React.ReactNode; label?: string }) {
  return <div className="lk-toolbar" role={label ? "group" : undefined} aria-label={label}>{children}</div>;
}

/** Filters with counts, as segmented buttons. */
export function FilterChips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; count?: number; hidden?: boolean }[]; onChange: (value: T) => void }) {
  return <div className="lk-segments" role="group" aria-label={label}>
    {options.filter(option => !option.hidden).map(option => <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
      {option.label}{option.count !== undefined && <span>{option.count}</span>}
    </button>)}
  </div>;
}

/** A section of a settings page: a heading with something at its right, then the content. */
export function Card({ title, aside, children, className = "", label, id }: { title?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode; className?: string; label?: string; id?: string }) {
  return <section className={`lk-section ${className}`.trim()} aria-label={label} id={id}>
    {(title || aside) && <div className="lk-section-head">{title && <h2>{title}</h2>}{aside && <div className="lk-section-aside">{aside}</div>}</div>}
    {children}
  </section>;
}

/** One settings row: name, explanation and where it appears on the left; the control on the right. */
export function FormRow({ label, htmlFor, description, where, children }: { label: string; htmlFor?: string; description?: React.ReactNode; where?: string[]; children: React.ReactNode }) {
  return <div className="form-row">
    <div className="form-row-label">
      {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
      {description && <p>{description}</p>}
      {where && <p className="form-row-where"><span>出现在</span>{where.map(place => <span key={place} className="where-tag">{place}</span>)}</p>}
    </div>
    <div className="form-row-control">{children}</div>
  </div>;
}

/** Live checks shown under a field, each ticked when met. */
export function Checklist({ items, id }: { items: { ok: boolean; text: React.ReactNode }[]; id?: string }) {
  return <ul className="checklist" id={id}>{items.map((item, index) => <li key={index} data-ok={item.ok || undefined}>{item.text}<span className="sr-only">{item.ok ? "（已满足）" : "（未满足）"}</span></li>)}</ul>;
}
