# Teknik bağlam

- Node 22, TypeScript (yalnızca sunucu), Express, Socket.IO, qrcode, helmet
- İstemci derlemesiz düz JS/CSS, morphdom; yazı tipleri depoda (Grenze Gotisch, Alegreya Sans, ikisi de OFL)
- Seslendirme tarayıcının `speechSynthesis` özelliğidir, Türkçe ses cihaza bağlıdır
- Wake Lock yalnızca https'te çalışır; titreşim iPhone'da yoktur
- Bellekte durum, tek süreç; Railway
- Yayın: https://vampirehunt-production.up.railway.app (Railway `glistening-intuition`, Free plan, boşta uyur). `main`e gelen oyun değişikliği otomatik kurulur ve süren oyunları bitirir
