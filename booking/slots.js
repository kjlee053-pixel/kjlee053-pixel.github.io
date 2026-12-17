// 예약 시간 셈 — 화면·저장과 떨어진 순수 함수. 시각은 기기 시간대와 상관없이 늘 한국 시각(UTC+9)으로 센다.
// node 로 바로 시험한다: node booking-test.mjs (시험 파일은 저장소에 넣지 않는다)

const KST = 9 * 3600e3;
const WD = ['일', '월', '화', '수', '목', '금', '토'];

export function kstParts(ms) {
  const t = new Date(ms + KST);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay(),
           hh: t.getUTCHours(), mi: t.getUTCMinutes() };
}
export const pad = (n) => String(n).padStart(2, '0');
export const ymdOf = (p) => `${p.y}${pad(p.m)}${pad(p.d)}`;
export function kstMs(y, m, d, hh = 0, mi = 0) { return Date.UTC(y, m - 1, d, hh, mi) - KST; }
export function ymdMs(ymd, hhmm = '00:00') {
  const [hh, mi] = hhmm.split(':').map(Number);
  return kstMs(+ymd.slice(0, 4), +ymd.slice(4, 6), +ymd.slice(6, 8), hh, mi);
}
export const slotIdOf = (ymd, hhmm) => `${ymd}-${hhmm.replace(':', '')}`;
export function dayLabel(ymd) {
  const p = kstParts(ymdMs(ymd));
  return `${p.m}월 ${p.d}일(${WD[p.wd]})`;
}
export function timeLabel(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const ap = h < 12 ? '오전' : '오후';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${ap} ${h12}:${pad(m)}`;
}

const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const fromMin = (n) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;

// "10:00-12:00, 13:00-19:00" ↔ [["10:00","12:00"],["13:00","19:00"]] — 관리 화면에서 요일마다 한 줄로 적는다
export function parseRanges(text) {
  const out = [];
  for (const part of String(text || '').split(/[,\n]/)) {
    const s = part.trim();
    if (!s) continue;
    const m = s.match(/^(\d{1,2}):?(\d{2})\s*[-~]\s*(\d{1,2}):?(\d{2})$/);
    if (!m) throw new Error(`'${s}' 를 읽지 못했어요. 10:00-19:00 처럼 적어 주세요`);
    const a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
    if (+m[2] > 59 || +m[4] > 59 || b > 24 * 60 || a >= b) throw new Error(`'${s}' 의 시각을 확인해 주세요`);
    out.push([fromMin(a), fromMin(b)]);
  }
  return out.sort((x, y) => toMin(x[0]) - toMin(y[0]));
}
export const formatRanges = (r) => (r || []).map(([a, b]) => `${a}-${b}`).join(', ');

// 오늘부터 daysAhead 일. 쉬는 요일·쉬는 날·숙소 손님이 머무는 날(busy)은 open=false
export function dayList(settings, nowMs, busy = new Set()) {
  const t = kstParts(nowMs);
  const out = [];
  for (let i = 0; i < settings.daysAhead; i++) {
    const p = kstParts(kstMs(t.y, t.m, t.d + i, 12));
    const ymd = ymdOf(p);
    const ranges = settings.weekly[String(p.wd)] || [];
    const closed = (settings.closed || []).includes(ymd);
    const stay = busy.has(ymd);
    out.push({ ymd, m: p.m, d: p.d, wd: p.wd, wdName: WD[p.wd], stay, open: ranges.length > 0 && !closed && !stay });
  }
  return out;
}

// 그 날의 칸. state: free · taken(예약됨·막음) · past(이미 지났거나 너무 가까움)
export function slotList(settings, ymd, nowMs, taken, busy = new Set()) {
  const p = kstParts(ymdMs(ymd));
  if ((settings.closed || []).includes(ymd) || busy.has(ymd)) return [];
  const ranges = settings.weekly[String(p.wd)] || [];
  const step = settings.slotMin;
  const earliest = nowMs + settings.leadHours * 3600e3;
  const out = [];
  for (const [a, b] of ranges) {
    for (let t = toMin(a); t + step <= toMin(b); t += step) {
      const hhmm = fromMin(t);
      const id = slotIdOf(ymd, hhmm);
      const at = ymdMs(ymd, hhmm);
      const state = at < earliest ? 'past' : taken.has(id) ? 'taken' : 'free';
      out.push({ id, hhmm, label: timeLabel(hhmm), at, state });
    }
  }
  return out;
}

// 휴대폰 번호 — 숫자만 남겨 010-1234-5678 꼴로. 맞지 않으면 null
export function normPhone(s) {
  const d = String(s || '').replace(/\D/g, '');
  if (/^01[016789]\d{7,8}$/.test(d)) return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  if (/^0\d{8,10}$/.test(d)) return d; // 유선 — 그대로
  return null;
}

// 예약 문서 — Firestore 규칙(firestore.rules 의 bookings)과 같은 모양·길이 제한
export const LIMIT = { name: 20, phone: 13, birth: 40, memo: 300, type: 20, method: 20, src: 10 };
export function makeBooking(form, slot, settings) {
  const err = [];
  const name = String(form.name || '').trim();
  const phone = normPhone(form.phone);
  if (!name) err.push('name');
  if (name.length > LIMIT.name) err.push('name');
  if (!phone) err.push('phone');
  if (!settings.types.includes(form.type)) err.push('type');
  if (!settings.methods.includes(form.method)) err.push('method');
  if (!slot || slot.state !== 'free') err.push('slot');
  if (!form.agree) err.push('agree');
  const birth = String(form.birth || '').trim().slice(0, LIMIT.birth);
  if (!birth && (settings.birthRequired || []).includes(form.type)) err.push('birth');
  const memo = String(form.memo || '').trim().slice(0, LIMIT.memo);
  if (err.length) return { err: [...new Set(err)] };
  return { data: {
    slot: slot.id, day: slot.id.slice(0, 8), time: slot.hhmm, atMs: slot.at,
    type: form.type, method: form.method, name, phone, birth, memo,
    src: String(form.src || '').replace(/[^a-z0-9_-]/gi, '').slice(0, LIMIT.src),
  } };
}
