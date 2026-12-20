const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd4 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });
const num = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

type N = string | number | null | undefined;
const n = (v: N) => (v === null || v === undefined || v === '' ? null : Number(v));

export const fmt = {
  money: (v: N) => (n(v) === null ? '—' : usd.format(n(v)!)),
  /** Unit prices carry up to 4 decimals (e.g. $0.304). */
  price: (v: N) => (n(v) === null ? '—' : usd4.format(n(v)!)),
  qty: (v: N) => (n(v) === null ? '—' : num.format(n(v)!)),
  compactMoney: (v: N) => (n(v) === null ? '—' : '$' + compact.format(n(v)!)),
  pct: (v: N) => (n(v) === null ? '—' : `${num.format(n(v)!)}%`),
  date: (v?: string | Date | null) => (v ? new Date(v).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'),
  dateTime: (v?: string | Date | null) => (v ? new Date(v).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'),
  label: (v?: string | null) => (v ? v.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : '—'),
  name: (u?: { firstName?: string | null; lastName?: string | null } | null) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '—'),
  address: (a?: any) => (a && a.line1 ? [a.attention, a.line1, a.line2, `${a.city}, ${a.state} ${a.postalCode}`].filter(Boolean).join(', ') : '—'),
};

export const toNum = (v: N) => n(v) ?? 0;
export const todayISO = () => new Date().toISOString().slice(0, 10);
export const daysAgoISO = (d: number) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
