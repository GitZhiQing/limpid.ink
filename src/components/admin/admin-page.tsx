"use client";

/* The one page frame every admin page uses (spec: "页面骨架"): a heading with a one-line summary and the
   page's buttons, a toolbar on one line, then the main card. Settings-like forms are rows with the
   explanation on the left and the control on the right. */

export function PageHeading({ title, summary, children }: { title: string; summary?: React.ReactNode; children?: React.ReactNode }) {
  return <div className="admin-page-heading">
    <div><h1>{title}</h1>{summary && <p className="admin-page-description">{summary}</p>}</div>
    {children && <div className="admin-page-actions">{children}</div>}
  </div>;
}

export function Toolbar({ children, label }: { children: React.ReactNode; label?: string }) {
  return <div className="admin-toolbar" role={label ? "group" : undefined} aria-label={label}>{children}</div>;
}

/** Status filters: one row of labelled counts. The recycle bin, if any, comes last after a divider. */
export function FilterChips<T extends string>({ label, value, options, onChange, trailing }: { label: string; value: T; options: { value: T; label: string; count?: number; hidden?: boolean }[]; onChange: (value: T) => void; trailing?: { value: T; label: string; count?: number } }) {
  const chip = (option: { value: T; label: string; count?: number }) => <button key={option.value} type="button" className="filter-chip" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
    {option.label}{option.count !== undefined && <span className="filter-chip-count">{option.count}</span>}
  </button>;
  return <div className="filter-chips" role="group" aria-label={label}>
    {options.filter(option => !option.hidden).map(chip)}
    {trailing && <><span className="filter-chip-divider" aria-hidden="true" />{chip(trailing)}</>}
  </div>;
}

/** A card with an optional heading row. */
export function Card({ title, aside, children, className = "", label, id }: { title?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode; className?: string; label?: string; id?: string }) {
  return <section className={`admin-card ${className}`.trim()} aria-label={label} id={id}>
    {(title || aside) && <div className="card-heading">{title && <h2>{title}</h2>}{aside && <div className="card-heading-aside">{aside}</div>}</div>}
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
