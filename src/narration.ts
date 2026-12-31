import type { Role, Winner } from './game';

/**
 * Anlatıcının sesli okuduğu cümleler. Hem ekranda yazar hem seslendirilir.
 * Adlara ek getirilmez (Ayşe'yi, Can'ı...): ek uyumu bozulunca kulağa kötü geliyor.
 */

export const ROLE_NAMES: Record<Role, string> = {
  vampir: 'Vampir',
  koylu: 'Köylü',
  doktor: 'Doktor',
  gozcu: 'Gözcü',
  soytari: 'Soytarı',
};

type Rng = () => number;
const one = (rng: Rng, lines: string[]) => lines[Math.floor(rng() * lines.length)];
const was = (role: Role | null) => (role ? ` Rolü: ${ROLE_NAMES[role]}.` : ' Rolü sır olarak kaldı.');

export const reveal = () =>
  'Köye hoş geldiniz. Telefonunuzu kendinize çevirin ve karta basılı tutup rolünüze bakın. Kimseye göstermeyin.';

export const intro = () =>
  'Güneş daha batmadı, vampirler henüz uyanmadı. Biraz konuşun, birbirinizi tartın. Hazır olan geceye geç düğmesine bassın.';

export const runoff = (names: string[]) =>
  `Oylar eşit çıktı: ${names.join(', ')}. Yalnızca bu kişiler arasında bir kez daha oy verin.`;

export const night = (round: number, rng: Rng) =>
  (round === 1
    ? 'Köyde ilk gece. Kimse konuşmasın. '
    : one(rng, ['Güneş battı, köy yine karanlıkta. ', 'Işıklar söndü, köpekler sustu. ', 'Gece oldu, kapılar kilitlendi. '])) +
  'Herkes telefonuna baksın, bir eve dokunup onaylasın.';

export const death = (name: string, role: Role | null, rng: Rng) =>
  one(rng, [
    'Sabah oldu ama bir evin perdesi açılmadı. ',
    'Horozlar öttü, köy uyandı. Biri hariç. ',
    'Gün ağardı. Köy meydanında kötü bir haber var. ',
  ]) + `Bu gece aramızdan ayrılan: ${name}.` + was(role);

export const quietNight = (calm: boolean, rng: Rng) =>
  calm
    ? 'Sabah oldu. İlk gece sakin geçti, herkes hayatta. Ama vampirler aranızda.'
    : one(rng, ['Sabah oldu. Şaşırtıcı ama herkes hayatta.', 'Horozlar öttü, bütün perdeler açıldı. Bu gece kimse ölmedi.']);

export const day = (rng: Rng) =>
  one(rng, [
    'Şimdi konuşma vakti. Kim gece tuhaf davrandı?',
    'Söz köyün. Kimden şüpheleniyorsunuz, neden?',
    'Tartışma başladı. Susanlara da soru sorun.',
  ]) + ' Hazır olan, oylamaya geç düğmesine bassın.';

export const vote = (rng: Rng) =>
  one(rng, ['Karar vakti.', 'Güneş alçalıyor, köy karar verecek.']) +
  ' Konuşma bitti. Herkes oyunu telefonundan versin.';

export const hanged = (name: string, role: Role | null) => `Köy kararını verdi. Köyden kovulan: ${name}.` + was(role);

export const nobodyHanged = (blank: boolean) =>
  blank ? 'Köy karar veremedi, boş oylar çoğunlukta. Bugün kimse kovulmadı.' : 'Oylar eşit çıktı. Bugün kimse kovulmadı.';

export const over = (winner: Winner, lastName: string | null) =>
  (lastName ? `Son giden: ${lastName}. ` : '') +
  {
    koy: 'Köyde vampir kalmadı. Köylüler kazandı!',
    vampir: 'Artık köyü savunacak kimse kalmadı. Vampirler kazandı!',
    soytari: 'Soytarı tam da bunu istiyordu. Soytarı kazandı!',
  }[winner];
