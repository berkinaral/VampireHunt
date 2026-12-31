# Vampir Köylü

<p align="center">
  <a href="https://vampirehunt-production.up.railway.app"><img src="docs/qr.png" width="280" alt="Oyunu telefonda açan QR kodu"></a><br>
  <b>Telefonunun kamerasıyla okut ve oyna.</b><br>
  <a href="https://vampirehunt-production.up.railway.app">vampirehunt-production.up.railway.app</a>
</p>

1. Bir kişi bu kodu okutur ve **Yeni köy kur**'a basar.
2. Telefonunda o oyuna özel bir QR ve 4 harfli kod çıkar.
3. Diğerleri o QR'ı okutur ya da kodu yazar. Herkes aynı köyde.

Uygulama indirmek ya da aynı Wi-Fi'da olmak gerekmez. Bir süre kimse oynamadıysa ilk açılış biraz sürebilir.

## Oyun hakkında

Arkadaşlarla aynı masada oynanan Vampir Köylü için otomatik anlatıcı. Anlatıcılığı telefon yapar, böylece kimse oyunun dışında kalmaz.

## Nasıl işler

1. Köyü kuran kişi (muhtar) QR kodu gösterir, herkes kendi telefonundan girer.
2. Herkes karta basılı tutup rolüne bakar.
3. Gece **herkes** bir ev seçer. Köylüler vampir tahmini yapar, böylece ekrana dokunmak kimseyi ele vermez.
4. Sabah anlatıcı ne olduğunu sesli okur. Yüz yüze tartışılır, sonra telefondan oy verilir.
5. Vampirler bitince köy, vampirler kalanların yarısına ulaşınca vampirler kazanır.

4-20 kişi. Roller: Vampir, Köylü, Doktor, Gözcü, Soytarı.

Köyü kuran kişi önce kuralları belirler: her rolden kaç kişi olacağı, ilk geceden önceki tartışma, günlük tartışma, oylama ve gece süreleri, eşitlikte tekrar oylama, ölenin rolünün açıklanması, oyların açık ya da kapalı olması, ilk gecenin sakin geçmesi. Seçimler telefonunda saklanır, sonraki köy aynı ayarlarla açılır.

Tablet, bilgisayar ya da televizyonda `/masa/KOD` açılırsa ortak ekran olur ve anlatımı o yapar.

## Çalıştırma

Node 22 gerekir.

```bash
npm install
npm run dev
```

Terminalde yazan `http://192.168...:3000` adresini aynı Wi-Fi'daki telefonlarda aç. Yerel ağda (http) tarayıcılar ekranın açık kalmasına izin vermez; internete kurulan https sürümünde ekran kapanmaz.

## Test

```bash
npm test                                      # kurallar, gizlilik, 2000 rastgele oyun
npx playwright install chromium               # bir kez
npx tsc && node test/browser.mjs              # 7 telefon ve masa ekranıyla gerçek oyun
```

## Anlatıcının sesi

Ses, ücretsiz ve açık bir yapay zekâ modeliyle ([Supertonic 3](https://github.com/supertone-inc/supertonic), Supertone Inc.) önceden kaydedildi; kayıtlar `public/ses` klasöründe. Oyun sırasında dış servis kullanılmaz. Cümleler `src/narration.ts`, okunabilen adlar `scripts/adlar.txt` içinde. İkisinden biri değişince `scripts/ses.py` yeniden çalıştırılır.

## Yayına alma

Railway depoyu `railway.toml` ile kurar (`npm run build`, `npm start`, `/health`). Veritabanı yoktur, oyunlar bellekte durur: sunucu yeniden başlarsa süren oyunlar biter. Tek kopya çalıştırılmalıdır.

## Dosyalar

| Yer | İş |
| --- | --- |
| `src/game.ts` | Kurallar, evreler, süreler, kimin neyi görebileceği |
| `src/narration.ts` | Anlatıcının cümleleri |
| `src/server.ts` | Bağlantılar, odalar, QR |
| `public/` | Telefon ve masa ekranı |
