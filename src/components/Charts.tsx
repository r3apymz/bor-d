import { cx } from '../lib/util';

export function Bars({ data, format, highlight }: { data: { key: string; label: string; value: number }[]; format: (v: number) => string; highlight?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="bars" role="img" aria-label={data.map((d) => `${d.label}: ${format(d.value)}`).join(', ')}>
      {data.map((d) => (
        <div key={d.key} className={cx('b', d.key === highlight && 'on')} title={`${d.label}: ${format(d.value)}`}>
          <div style={{ height: `${Math.max(1.5, (d.value / max) * 100)}%` }} />
          <span>{d.label}</span>
        </div>
      ))}
    </div>
  );
}

export function HBars({ rows, format, total }: { rows: { key: string; label: string; value: number; color: string }[]; format: (v: number) => string; total?: number }) {
  const max = total ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div>
      {rows.map((r) => (
        <div key={r.key} className="hbar">
          <span className="row" style={{ minWidth: 0 }}><span className="dot" style={{ background: r.color }} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span></span>
          <span className="num muted">{format(r.value)} <span className="faint small">{max ? Math.round((r.value / max) * 100) : 0}%</span></span>
          <div className="track"><div style={{ width: `${(r.value / max) * 100}%`, background: r.color }} /></div>
        </div>
      ))}
    </div>
  );
}

/** One bar per day of the month; today highlighted, future days faint. Derived from real records only. */
export function DayBars({ values, today, label }: { values: number[]; today: number; label: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className="daybars" role="img" aria-label={label}>
      {values.map((v, i) => (
        <i key={i} className={cx(i + 1 === today && 'today', i + 1 > today && 'future')}
          style={{ height: i + 1 > today ? '3%' : `${Math.max(3, (v / max) * 100)}%` }} />
      ))}
    </div>
  );
}
