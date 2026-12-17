// 예약 화면 설정. FIREBASE 는 Firebase 콘솔 → 프로젝트 설정 → 내 앱 → 웹 앱(</>) 을 추가하면 나오는 값을 그대로 옮긴다.
// 웹 앱 설정값은 공개되어도 되는 값이다(접근은 firestore.rules 가 막는다). 비어 있으면 예약 화면은 '준비 중'을 보인다.
export const FIREBASE = {
  apiKey: 'AIzaSyAsIlc20JcCvetBKnHiu2RsDSwSNhCjE9Q',
  authDomain: 'kj-fortune-app.firebaseapp.com',
  projectId: 'kj-fortune-app',
  appId: '1:61547655973:web:622cd70d8fd1189a8160cc',
};

// App Check — 이 프로젝트의 Firestore 는 App Check 가 '적용됨'이라, 등록된 앱의 요청만 받는다(KJ 만세력 앱 보호).
// Firebase 콘솔 → App Check → 앱 → 웹 앱에 reCAPTCHA Enterprise 사이트 키를 등록하고 같은 키를 여기에 넣는다.
// 사이트 키는 공개되는 값이다. 비어 있으면 App Check 없이 요청해 Firestore 가 모두 막는다.
export const APPCHECK_SITE_KEY = '6Le46UkuAAAAAMdWFHKw5Cj2K6jp_Ze39WIGin9z';

// 관리 화면에서 아직 한 번도 저장하지 않았을 때 쓰는 값. 관리 화면 '설정'에서 저장하면 그 값이 앞선다.
export const DEFAULTS = {
  types: ['사주', '자미두수', '타로', '작명', '궁합', '기타 상담'],
  // 이 상담을 고르면 생년월일시를 꼭 적어야 예약된다(2026-12-17 사용자)
  birthRequired: ['사주', '자미두수', '작명'],
  methods: ['전화 상담', '방문 상담', '메시지 상담'],
  // 요일(0=일 … 6=토)마다 여는 시간. 빈 칸은 쉬는 날. 오전 8시~오후 8시, 점심시간도 받는다(2026-12-17 사용자)
  weekly: {
    0: [['08:00', '20:00']],
    1: [['08:00', '20:00']],
    2: [['08:00', '20:00']],
    3: [['08:00', '20:00']],
    4: [['08:00', '20:00']],
    5: [['08:00', '20:00']],
    6: [['08:00', '20:00']],
  },
  slotMin: 60,     // 한 칸 길이(분)
  daysAhead: 21,   // 오늘부터 며칠 앞까지 받을지
  leadHours: 3,    // 지금부터 몇 시간 뒤 칸부터 받을지
  closed: [],      // 쉬는 날 'YYYYMMDD'
  notice: '예약을 바꾸거나 취소하실 때는 문자로 알려 주세요.',
  keepDays: 365,   // 상담일이 지나고 며칠 뒤 지울지(관리 화면 '지난 예약 지우기')
};
