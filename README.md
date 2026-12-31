# Vampir Köylü

Arkadaşlarla aynı masada oynanan Vampir Köylü için otomatik anlatıcı. Anlatıcılığı telefon yapar, böylece kimse oyunun dışında kalmaz.

Uygulama kurmak gerekmez. Bir kişi köyü kurar, diğerleri QR kodu okutup adını yazar.

## Nasıl işler

1. Köyü kuran kişi (muhtar) QR kodu gösterir, herkes kendi telefonundan girer.
2. Herkes karta basılı tutup rolüne bakar.
3. Gece **herkes** bir ev seçer. Köylüler vampir tahmini yapar, böylece ekrana dokunmak kimseyi ele vermez.
4. Sabah anlatıcı ne olduğunu sesli okur. Yüz yüze tartışılır, sonra telefondan oy verilir.
5. Vampirler bitince köy, vampirler kalanların yarısına ulaşınca vampirler kazanır.

4-20 kişi. Roller: Vampir, Köylü, Doktor, Gözcü, Soytarı.

Köyü kuran kişi önce kuralları belirler: her rolden kaç kişi olacağı, tartışma, oylama ve gece süreleri, ölenin rolünün açıklanması, oyların açık ya da kapalı olması, ilk gecenin sakin geçmesi. Seçimler telefonunda saklanır, sonraki köy aynı ayarlarla açılır.

Tablet, bilgisayar ya da televizyonda `/masa/KOD` açılırsa ortak ekran olur ve anlatımı o yapar.

## Çalıştırma

Node 20 veya üstü gerekir.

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

## Yayına alma

Railway depoyu `railway.toml` ile kurar (`npm run build`, `npm start`, `/health`). Veritabanı yoktur, oyunlar bellekte durur: sunucu yeniden başlarsa süren oyunlar biter. Tek kopya çalıştırılmalıdır.

## Dosyalar

| Yer | İş |
| --- | --- |
| `src/game.ts` | Kurallar, evreler, süreler, kimin neyi görebileceği |
| `src/narration.ts` | Anlatıcının cümleleri |
| `src/server.ts` | Bağlantılar, odalar, QR |
| `public/` | Telefon ve masa ekranı |
