# Teknik bağlam

- Node 22, TypeScript (yalnızca sunucu), Express, Socket.IO, qrcode, helmet
- İstemci derlemesiz düz JS/CSS, morphdom; yazı tipleri depoda (Grenze Gotisch, Alegreya Sans, ikisi de OFL)
- Seslendirme hazır mp3 kayıtlarıdır (Supertonic 3, 6 numaralı ses; `scripts/ses.py`). Kaydı olmayan adda anlatıcı "Adını ekranda görüyorsunuz" der
- Sunucu Singapur'da, Türkiye'den gidiş dönüş ~430 ms: dokunuşlar arayüzde sunucuyu beklemeden gösterilir
- Wake Lock yalnızca https'te çalışır; titreşim iPhone'da yoktur
- Bellekte durum, tek süreç; Railway
- Yayın: https://vampirehunt-production.up.railway.app (Railway `glistening-intuition`, Free plan, boşta uyur). `main`e gelen oyun değişikliği otomatik kurulur ve süren oyunları bitirir
