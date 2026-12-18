// 날짜 고르기 달력(2026-12-18 사용자 "달력 형식으로", "년도 및 월일도 선택할 수 있게") — 손님 예약 화면과 관리 화면 '시간 막기'가 함께 쓴다.
// days 는 dayList 의 결과(예약을 받는 날들), ym 은 보일 달 'YYYYMM'. 받는 날이 걸친 달만 넘길 수 있다.
// h 는 부르는 화면의 요소 만들기 함수. ok(d) 가 참인 날만 누를 수 있다.
import { kstParts, ymdMs, pad, dayLabel } from './slots.js';

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const ymName = (ym) => `${+ym.slice(0, 4)}년 ${+ym.slice(4)}월`;

export function monthCal(h, days, ym, { sel, ok, onPick, onMonth, today }) {
  const months = [...new Set(days.map((d) => d.ymd.slice(0, 6)))];
  if (!months.includes(ym)) ym = months[0];
  const i = months.indexOf(ym);
  const y = +ym.slice(0, 4), m = +ym.slice(4);
  const lead = kstParts(ymdMs(ym + '01')).wd;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const by = new Map(days.map((d) => [d.ymd, d]));
  const cells = [];
  for (let k = 0; k < lead; k++) cells.push(h('span', {}));
  for (let d = 1; d <= last; d++) {
    const ymd = ym + pad(d);
    const info = by.get(ymd);
    const can = !!info && ok(info);
    cells.push(h('button', { type: 'button', class: 'cd' + ((lead + d - 1) % 7 === 0 ? ' sun' : '') + (ymd === today ? ' today' : ''),
      disabled: !can, 'aria-pressed': String(sel === ymd), 'aria-label': dayLabel(ymd) + (can ? '' : ' 예약 불가'),
      on: { click: () => onPick(ymd) } }, d));
  }
  const nav = (step, label, text) => h('button', { type: 'button', class: 'calnav', 'aria-label': label,
    disabled: !months[i + step], on: { click: () => onMonth(months[i + step]) } }, text);
  return h('div', { class: 'cal' },
    h('div', { class: 'calhead' },
      nav(-1, '앞 달', '‹'),
      h('select', { 'aria-label': '년 월', on: { change: (e) => onMonth(e.target.value) } },
        months.map((v) => h('option', { value: v, selected: v === ym }, ymName(v)))),
      nav(1, '다음 달', '›')),
    h('div', { class: 'calgrid' }, WD.map((w, k) => h('span', { class: 'wd' + (k === 0 ? ' sun' : '') }, w)), cells));
}
