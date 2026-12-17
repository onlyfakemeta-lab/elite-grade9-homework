// Pure helpers (no network) so they can be unit-tested.
export function norm(s) {
  return String(s || '').normalize('NFKC').replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function textOf(m) {
  const x = m?.message;
  if (!x) return '';
  const inner = x.ephemeralMessage?.message || x.viewOnceMessage?.message || x;
  return (inner.conversation || inner.extendedTextMessage?.text || inner.imageMessage?.caption ||
    inner.videoMessage?.caption || inner.documentMessage?.caption || '').trim();
}

const p2 = n => String(n).padStart(2, '0');

// Android export style. The sender is always the neutral word "member": real names and
// numbers never leave the bridge.
export function toExportLines(items) {
  return items.map(({ ts, text }) => {
    const d = new Date(ts * 1000);
    const head = `${d.getDate()}/${d.getMonth() + 1}/${String(d.getFullYear()).slice(2)}, ${p2(d.getHours())}:${p2(d.getMinutes())} - member: `;
    return head + text.replace(/\r/g, '');
  }).join('\n');
}
