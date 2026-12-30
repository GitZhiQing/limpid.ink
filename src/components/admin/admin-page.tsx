"use client";

/* Settings pieces on white paper: no cards. A section is a small heading and a hairline; a form field
   is one column, the label over the control and a quiet line of help under it; filters are the same
   segmented buttons as the rest of the admin. */

/** A page's heading inside its own content column: the title, a quiet line, and its buttons. */
export function PageHeading({ title, id, summary, children }: { title: string; id?: string; summary?: React.ReactNode; children?: React.ReactNode }) {
  return <header className="lk-page-head">
    <div><h1 id={id} tabIndex={id ? -1 : undefined}>{title}</h1>{summary && <p className="lk-page-summary">{summary}</p>}</div>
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

/** One settings field, stacked: the label, the control, then the help and the error under it. The help
 *  is linked to the control so a screen reader reads it with the field. */
export function FormField({ label, htmlFor, help, error, children }: { label: string; htmlFor: string; help?: React.ReactNode; error?: string; children: React.ReactNode }) {
  return <div className="settings-field">
    <label htmlFor={htmlFor}>{label}</label>
    {children}
    {help && <p className="settings-help" id={`${htmlFor}-help`}>{help}</p>}
    {error && <p className="form-error" id={`${htmlFor}-error`}>{error}</p>}
  </div>;
}

/** Live checks shown under a field, each ticked when met. */
export function Checklist({ items, id }: { items: { ok: boolean; text: React.ReactNode }[]; id?: string }) {
  return <ul className="checklist" id={id}>{items.map((item, index) => <li key={index} data-ok={item.ok || undefined}>{item.text}<span className="sr-only">{item.ok ? "（已满足）" : "（未满足）"}</span></li>)}</ul>;
}
