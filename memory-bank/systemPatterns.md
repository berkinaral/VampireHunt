# Sistem kalıpları

- `Game` saf bir durum makinesidir: lobby → reveal → night → dawn → day → vote → verdict → night ... → over. Saat ve rastgelelik dışarıdan verilir, ağ bilmez.
- `round === 0` iken `day`, ilk geceden önceki tartışmadır ve geceye bağlanır. Eşitlikte `vote` bir kez `runoff` adaylarıyla tekrarlanır.
- Sunucu her değişiklikte her oyuncuya **kendi** görünümünü (`viewFor`) tek `state` olayıyla yollar. Ayrı ayrı evre/zamanlayıcı/oy olayı yoktur. Eski sürümde oylama bu olaylar uyuşmadığı için bozuktu.
- Gizli bilgi yalnızca `viewFor` içinde elenir. Yeni alan eklerken "gizli bilgi sızmaz" testini genişlet.
- İstemci kural bilmez: `state` → HTML → morphdom. Sayaç `deadline` ile yerelde hesaplanır.
- Oyuncu kimliği localStorage'daki `token` ile korunur (`resume`).
- Köy çizimi hem dekor hem oyuncu listesidir; gökyüzü rengi evreyi, ay/güneş süreyi gösterir.
