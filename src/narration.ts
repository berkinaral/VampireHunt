import type { Role, Winner } from './game';

/**
 * Anlatıcının cümleleri. Her cümlenin public/ses altında hazır bir kaydı var
 * (scripts/ses.py üretir), o yüzden cümle değişince kayıtlar yenilenmeli; test bunu denetler.
 * Adlara ek getirilmez (Ayşe'yi, Can'ı...), böylece ad kaydı cümlenin arkasına eklenebilir.
 */

/** `ad` varsa oyuncu adıdır: kendi kaydı çalınır, kaydı yoksa anlatıcı ekrana yönlendirir. */
export interface Part { t: string; ad?: string }
export interface Narration { text: string; parts: Part[] }

const L = {
  reveal: ['Köye hoş geldiniz. Şimdi telefonunuzu kendinize çevirin, karta basılı tutun ve rolünüze bakın. Sakın kimseye göstermeyin.'],
  intro: ['Güneş daha batmadı, vampirler henüz uyanmadı. Biraz konuşun, birbirinizi tartın. Hazır olan, geceye geç düğmesine bassın.'],
  firstNight: ['Ve köyde ilk gece başlıyor. Artık kimse konuşmasın.'],
  night: [
    'Güneş battı. Köy yine karanlıkta.',
    'Işıklar söndü, köpekler bile sustu.',
    'Gece oldu. Bütün kapılar kilitlendi.',
    'Köye yine gece çöktü. Bakalım sabaha kim çıkacak.',
  ],
  nightAsk: ['Herkes telefonuna baksın, bir eve dokunup onaylasın.'],
  badMorning: [
    'Sabah oldu. Ama bir evin perdesi hiç açılmadı.',
    'Horozlar öttü, köy uyandı. Biri hariç.',
    'Gün ağardı. Ne yazık ki köy meydanında kötü bir haber var.',
    'Günaydın demek isterdim, ama bu sabah bir kişi eksiğiz.',
  ],
  died: ['Bu gece aramızdan ayrılan:'],
  calm: ['Sabah oldu. İlk gece sakin geçti, herkes hayatta. Ama unutmayın, vampirler aranızda.'],
  goodMorning: [
    'Sabah oldu. Şaşırtıcı ama, herkes hayatta!',
    'Horozlar öttü, bütün perdeler açıldı. Bu gece kimse ölmedi.',
  ],
  day: [
    'Şimdi konuşma vakti. Söyleyin bakalım, kim tuhaf davranıyor?',
    'Söz artık köyün. Kimden şüpheleniyorsunuz, neden?',
    'Tartışma başladı. Susanlara da soru sorun, belki bir bildikleri vardır.',
  ],
  dayAsk: ['Hazır olan, oylamaya geç düğmesine bassın.'],
  vote: ['Karar vakti geldi.', 'Güneş alçalıyor. Köy artık karar verecek.'],
  voteAsk: ['Konuşma bitti. Herkes oyunu telefonundan versin.'],
  tie: ['Oylar eşit çıktı:'],
  runoffAsk: ['Yalnızca bu kişiler arasında bir kez daha oy verin.'],
  hanged: ['Köy kararını verdi. Köyden kovulan:'],
  blank: ['Köy karar veremedi, boş oylar çoğunlukta. Bugün kimse kovulmadı.'],
  tieEnd: ['Oylar eşit çıktı. Bugün kimse kovulmadı.'],
  last: ['Son giden:'],
  secret: ['Rolü ise şimdilik bir sır.'],
  // Tarayıcının kendi söyledikleri
  tenSeconds: ['On saniye kaldı.'],
  hello: ['Merhaba. Bu akşam köyün anlatıcısı benim.'],
  seeName: ['Adını ekranda görüyorsunuz.'],
  seeNames: ['Adlarını ekranda görüyorsunuz.'],
};

const WAS: Record<Role, string> = {
  vampir: 'Meğer bir vampirmiş!',
  koylu: 'Meğer masum bir köylüymüş.',
  doktor: 'Meğer köyün doktoruymuş.',
  gozcu: 'Meğer köyün gözcüsüymüş.',
  soytari: 'Meğer köyün soytarısıymış.',
};
const WON: Record<Winner, string> = {
  koy: 'Köyde vampir kalmadı. Köylüler kazandı!',
  vampir: 'Artık köyü savunacak kimse kalmadı. Vampirler kazandı!',
  soytari: 'Soytarı tam da bunu istiyordu. Soytarı kazandı!',
};

/** Kaydı olması gereken bütün cümleler. */
export const allLines = (): string[] => [...Object.values(L).flat(), ...Object.values(WAS), ...Object.values(WON)];

type Rng = () => number;
const one = (rng: Rng, lines: string[]) => lines[Math.floor(rng() * lines.length)];
const name = (ad: string, end = '.'): Part => ({ t: ad + end, ad });

function tell(...items: (string | Part)[]): Narration {
  const parts = items.map((x) => (typeof x === 'string' ? { t: x } : x));
  return { text: parts.map((p) => p.t).join(' '), parts };
}

export const silence = (): Narration => ({ text: '', parts: [] });
export const reveal = () => tell(L.reveal[0]);
export const intro = () => tell(L.intro[0]);
export const night = (round: number, rng: Rng) => tell(round === 1 ? L.firstNight[0] : one(rng, L.night), L.nightAsk[0]);
export const death = (ad: string, role: Role | null, rng: Rng) =>
  tell(one(rng, L.badMorning), L.died[0], name(ad), role ? WAS[role] : L.secret[0]);
export const quietNight = (calm: boolean, rng: Rng) => tell(calm ? L.calm[0] : one(rng, L.goodMorning));
export const day = (rng: Rng) => tell(one(rng, L.day), L.dayAsk[0]);
export const vote = (rng: Rng) => tell(one(rng, L.vote), L.voteAsk[0]);
export const runoff = (names: string[]) =>
  tell(L.tie[0], ...names.map((n, i) => name(n, i < names.length - 1 ? ',' : '.')), L.runoffAsk[0]);
export const hanged = (ad: string, role: Role | null) => tell(L.hanged[0], name(ad), role ? WAS[role] : L.secret[0]);
export const nobodyHanged = (blank: boolean) => tell(blank ? L.blank[0] : L.tieEnd[0]);
export const over = (winner: Winner, last: string | null) => tell(...(last ? [L.last[0], name(last)] : []), WON[winner]);
