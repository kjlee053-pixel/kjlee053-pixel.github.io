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

// 숙소 손님 때문에 막는 것(booking_busy/public) → { days: 통째로 막는 날, spans: 막는 시간 [{a, b}] 밀리초 }.
// 서버가 spans 를 주면(2026-12-18 — 체크인 3시간 전부터 체크아웃 3시간 뒤까지만 막는다) 날은 통째로 막지 않는다
export function busyOf(data) {
  const spans = data && Array.isArray(data.spans) ? data.spans.filter((s) => s && s.b > s.a) : null;
  return { days: new Set(spans ? [] : (data && data.days) || []), spans: spans || [] };
}

// 그 날의 칸. state: free · taken(예약됨·막음·숙소 손님 시간) · past(이미 지났거나 너무 가까움)
export function slotList(settings, ymd, nowMs, taken, busy = new Set(), spans = []) {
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
      const stay = spans.some((s) => at < s.b && at + step * 60e3 > s.a);
      const state = at < earliest ? 'past' : taken.has(id) || stay ? 'taken' : 'free';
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

// 생년월일시 — 명식을 바로 세울 수 있게 칸마다 따로 받는다(2026-12-17 사용자: 양력·음력, 성별 선택란).
// form: birthDate('1990.03.15'·'19900315'), cal('solar'·'lunar'·'leap' 음력 윤달), birthTime('07:30'), noTime(시각 모름), sex('m'·'f')
// 필수 상담(required)이거나 생년월일을 적었으면 네 가지를 모두 본다. 돌려주는 data 는 예약 문서에 그대로 들어간다:
//   by·bm·bd, bh·bmin(모르면 -1), cal, sex, birth(관리 화면·캘린더에 보일 한 줄)
export const CAL_NAME = { solar: '양력', lunar: '음력', leap: '음력 윤달' };
// 태어난 시각 — 손으로 적은 글을 'HH:MM' 으로(2026-12-18 사용자 "시계가 너무 복잡해 직접 입력으로").
// '15:20' '1520' '7시 5분' '오후 3시 20분' '밤 11시' '3:20pm'. 읽지 못하면 null
export function parseTime(text) {
  const s = String(text || '').trim().toLowerCase();
  if (!s) return null;
  const pm = /오후|저녁|밤|pm|p\.m/.test(s), am = /오전|새벽|아침|am|a\.m/.test(s);
  const t = s.replace(/오전|오후|새벽|아침|저녁|밤|낮|[ap]\.?m\.?/g, ' ').replace(/시\s*반$/, '시 30분').trim();
  let m = t.match(/^(\d{1,2})\s*(?:시|:|\.|\s)\s*(\d{1,2})\s*분?$/) || t.match(/^(\d{1,2})\s*시?$/);
  if (!m) { const c = t.match(/^(\d{1,2})(\d{2})$/); if (c) m = c; }
  if (!m) return null;
  let hh = +m[1]; const mi = m[2] == null ? 0 : +m[2];
  if ((pm || am) && (hh < 1 || hh > 12)) { if (!(pm && hh > 12 && hh < 24)) return null; }
  if (pm && hh < 12) hh += 12;
  if (am && hh === 12) hh = 0;
  if (hh > 23 || mi > 59) return null;
  return `${pad(hh)}:${pad(mi)}`;
}
export const SEX_NAME = { m: '남성', f: '여성' };
export function parseBirth(form, required, nowYear = kstParts(Date.now()).y) {
  const raw = String(form.birthDate || '').trim();
  if (!raw && !required) return { err: [], data: {} };
  const err = [];
  const m = raw.match(/^(\d{4})(\d{2})(\d{2})$/) || raw.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/);
  let by = 0, bm = 0, bd = 0;
  if (m) { by = +m[1]; bm = +m[2]; bd = +m[3]; }
  const cal = CAL_NAME[form.cal] ? form.cal : '';
  const maxDay = cal === 'solar' || !cal ? new Date(Date.UTC(by, bm, 0)).getUTCDate() : 30; // 음력 달은 길어야 30일
  if (!m || by < 1900 || by > nowYear || bm < 1 || bm > 12 || bd < 1 || bd > maxDay) err.push('birth');
  if (!cal) err.push('cal');
  if (!SEX_NAME[form.sex]) err.push('sex');
  let bh = -1, bmin = -1;
  if (!form.noTime) {
    const t = parseTime(form.birthTime);
    if (t) { bh = +t.slice(0, 2); bmin = +t.slice(3); } else err.push('btime');
  }
  if (err.length) return { err, data: {} };
  const time = bh < 0 ? '시각 모름' : `${pad(bh)}:${pad(bmin)}`;
  return { err, data: { by, bm, bd, bh, bmin, cal, sex: form.sex,
    birth: `${by}.${pad(bm)}.${pad(bd)} ${CAL_NAME[cal]} ${time} · ${SEX_NAME[form.sex]}` } };
}

// 예약 문서 — Firestore 규칙(firestore.rules 의 bookings)과 같은 모양·길이 제한
export const LIMIT = { name: 20, phone: 13, birth: 40, memo: 300, type: 20, method: 20, src: 10, payer: 20 };
// 상담료와 선입금 — 금액이 있는 상담이고 입금 기한(payHours)이 있으면 선입금
export const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
export const priceOf = (settings, type) => { const p = (settings.prices || {})[type]; return Number.isInteger(p) && p > 0 ? p : 0; };
export const payOn = (settings, type) => settings.payHours > 0 && priceOf(settings, type) > 0;
// 입금 기한 — '오늘 오후 3:20' (날이 넘어가면 '내일 …')
export function dueLabel(fromMs, payHours, nowMs = fromMs) {
  const p = kstParts(fromMs + payHours * 3600e3);
  const same = ymdOf(p) === ymdOf(kstParts(nowMs));
  return `${same ? '오늘' : `${p.m}월 ${p.d}일`} ${timeLabel(`${pad(p.hh)}:${pad(p.mi)}`)}`;
}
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
  const price = priceOf(settings, form.type);
  if (payOn(settings, form.type) && !form.agreePay) err.push('pay');
  const payer = String(form.payer || '').trim().slice(0, LIMIT.payer);
  const bi = parseBirth(form, (settings.birthRequired || []).includes(form.type));
  err.push(...bi.err);
  const memo = String(form.memo || '').trim().slice(0, LIMIT.memo);
  if (err.length) return { err: [...new Set(err)] };
  return { data: {
    slot: slot.id, day: slot.id.slice(0, 8), time: slot.hhmm, atMs: slot.at,
    type: form.type, method: form.method, name, phone, memo, ...bi.data,
    ...(price ? { price } : {}), ...(price && payer ? { payer } : {}),
    src: String(form.src || '').replace(/[^a-z0-9_-]/gi, '').slice(0, LIMIT.src),
  } };
}
