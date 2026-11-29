# Guguk Game – LAN Multiplayer + Büyük Güncelleme

## 1. Dosyalar
| Dosya | Durum |
|---|---|
| `index.html` | **Değiştirildi** (aynı dosya, yeniden yazılmadı; eski kod yerinde, kayıt anahtarı `guguk_save_v2` aynı) |
| `server.js` | **Yeni** – PC üzerinde test sunucusu (bağımlılık yok) |
| `android/app/src/main/AndroidManifest.xml` | **Yeni** |
| `android/app/src/main/java/com/guguk/game/MainActivity.kt` | **Yeni** – WebView + JS köprüsü (`GugukLan`) |
| `android/app/src/main/java/com/guguk/game/LanServer.kt` | **Yeni** – telefonda çalışan WebSocket sunucusu + UDP keşif |

## 2. Mimari (neden böyle?)
Android WebView içindeki JavaScript **sunucu soketi açamaz**. Bu yüzden:
- **Host telefon**: native Kotlin küçük bir WebSocket rölesi çalıştırır (port 47800, harici kütüphane yok). Host'un kendi oyunu da `ws://127.0.0.1:47800`'e bağlanır.
- **Oda kodu** (`GUGUK-4821`): Host UDP 47801'de dinler. Misafir kodu yazınca Wi-Fi'ye UDP broadcast atar, host IP+port ile cevap verir. Bulunamazsa **host IP'sini elle** yazabilirsin (host lobisinde görünür).
- **Oyun mantığı**: Host telefon simülasyonu çalıştırır (hareket, saldırı, savunma, hasar, can, sonuç). Misafir sadece girdilerini yollar (~30 Hz) ve host'tan gelen durum paketlerini (~30 Hz) çizer. Ses/efekt olayları da host'tan gelir.
- **Bağlantı**: 1 sn'de bir ping; ping (ms) maç ekranında ve lobide görünür; 2.5 sn sessizlik = "weak signal", 6 sn = bağlantı koptu. Karşı taraf çıkınca sunucu anında bildirir → "CONNECTION LOST" ekranı.
- PvP'de upgrade/mastery bonusları **kapalı** (adil maç). Ödül: coin, XP, mastery XP.

## 3. Android entegrasyonu
1. Android Studio → *Empty Views Activity* (Kotlin, minSdk 24). Paket adı: `com.guguk.game` (farklıysa Kotlin dosyalarının `package` satırını değiştir).
2. `index.html` → `app/src/main/assets/index.html`
3. Manifest ve iki `.kt` dosyasını yukarıdaki yollara kopyala (varsayılan `MainActivity`'yi değiştir).
4. İzinler (manifest'te hazır): `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_MULTICAST_STATE` (broadcast keşfi için). `usesCleartextTraffic="true"` zorunlu (`ws://` düz metin). Konum izni **gerekmez**.
5. Build → iki telefona APK yükle.
> Cordova/Capacitor/web-to-APK gibi araçlar native sunucu eklemeye izin vermez; bu durumda host olunamaz. Bu proje düz Android Studio projesi varsayar.

## 4. İki telefonla test
1. İki telefon **aynı Wi-Fi**'de (veya biri hotspot açar, diğeri ona bağlanır). Router'da "AP/client isolation" kapalı olmalı.
2. Telefon A: **MULTIPLAYER → CREATE ROOM**. Kod (örn. GUGUK-4821) ve IP görünür.
3. Telefon B: **MULTIPLAYER → JOIN ROOM → ENTER ROOM CODE** (4 hane) → **CONNECT**. Bulamazsa **ENTER HOST IP** ile A'nın IP'sini yaz.
4. İkisi de **CHOOSE GUGUK** ile karakter seçip **READY** der; host arenayı seçer ve **START MATCH**.
5. Kopma testi: B'nin Wi-Fi'sini kapat → A'da "CONNECTION LOST".

**Android'siz test:** PC'de `index.html` ile aynı klasörde `node server.js`, iki telefonda `http://PC-IP:47800` aç → aynı Multiplayer menüsü.

## 5. Yeni içerik özeti
- **Guguk Valley** (ana menü): 25 seviyelik harita, 3 yıldız sistemi, mini-boss'lar (5/10/15/20), son 3 seviye **Painter → Walker → Monster**. Quick Fight'a **Guguk Valley** haritası da eklendi.
- **FINAL**: Campaign'in **tüm** seviyeleri bitmeden kilitli (menüde ve kodda `startFinal()` içinde kontrol). **Guguk Master** (3 fazlı, sadece burada çıkar) + kendi kendine savaşan AI müttefik. Not: Campaign 30→**40** seviyeye çıktı; 30'u bitirmiş eski kayıtlar FINAL için yeni 10 seviyeyi de bitirmeli.
- **Yeni Guguklar**: oynanabilir (mağazada) Guguktung (odun), Sakura, Pirate, Robot, Vampire; sadece düşman: Bandit, Golem, Sniper, Shaman, Reaper, Titan, Warden (her biri farklı AI davranışı: rush/tank/kite/caster/ambush).
- **Mastery** (karakter başına Lv 1-10, +%1.5 HP/+%1 DMG, ödül ve title'lar), **Profile** (isim, avatar, istatistik, title seçimi), **Rewards** (Wood/Silver/Golden kutu, Silver/Golden anahtar, elmas, Mastery Tonic, gem shop, streak ödülleri), **Settings** (ses, müzik, shake, titreşim, hasar sayıları, buton şeffaflığı, solak düzen, FPS).
- **Endless Tower**: koşu bazlı, checkpoint'ler, Elite/Boss/Treasure (blessing seçimi)/Modifier katları, milestone ödülleri, revive (ilki bedava, sonra 5 elmas).

## 6. Dürüst notlar
- **Test edilenler:** JS tüm ekranlar, tüm modlar, tüm özel saldırılar ve eski-kayıt uyumu Node'da çalıştırılarak denendi; iki oyun örneği `server.js` üzerinden gerçek WebSocket ile eşleşip maç oynadı, girdi/anlık durum/sonuç/rematch/kopma doğrulandı.
- **Test EDİLMEYENLER:** Kotlin kodunu burada derleyemedim ve gerçek telefonda denemedim (UDP keşif dahil). Derleme hatası çıkarsa bana hata metnini ver. Bazı cihazlarda broadcast engellenir; o zaman IP ile bağlan.
- Misafirde istemci tahmini yok: kendi hareketin ağ gecikmesi kadar (LAN'da ~50-100 ms) geç görünür.
- PvP'de istatistikler (hit/special sayıları) sadece host'ta sayılır; misafir maç/galibiyet/ödülü alır.
- Android'de uygulama arka plana alınırsa JS durur, rakip ~6 sn sonra kopma görür.

## 7. Güncelleme notları (son değişiklikler)
- **Create Room**: `startHost` artık Wi-Fi IP'si bulunamasa da odayı açar (lobide uyarı çıkar); UDP keşif portu açılamazsa oda yine çalışır (sadece otomatik listeleme olmaz); eski soket thread'lerinin kapanmayıp CPU yemesi düzeltildi. Hâlâ "LAN hosting unavailable" yazıyorsa oyun Android uygulaması (GugukLan köprüsü) ya da `server.js` üzerinden açılmıyordur: düz tarayıcıda/web-to-APK'da oda kurulamaz.
- **Join Room**: sol tarafta LAN'daki odaların canlı listesi (host adı, kod, 1/2 – FULL). Odaya dokununca doğrudan bağlanır; 3 sn'de bir otomatik yenilenir, REFRESH ile elle de yenilenir. Kod/IP ile bağlanma sağ tarafta duruyor. Keşif: UDP `GUGUK?*` broadcast → host `GUGUK!kod:port:isim:dolu` cevaplar. `server.js` de `/rooms` ile aynı listeyi verir.
- **Ana menü**: PROFILE artık sol üstte küçük ikon, SETTINGS sağ altta küçük ⚙ ikonu (menü ızgarasından çıkarıldı).
- İlk karede negatif dt yüzünden menü çizimi çökebiliyordu; düzeltildi.
- Kotlin dosyaları burada derlenemedi; derleme hatası olursa hata metnini ilet.

## 8. Guguk Dodge (yeni mod) + Kupa sistemi
- **Ana menü → GUGUK DODGE** (sağ sütun, DAILY QUESTS/ACHIEVEMENTS/CPU altında). Karakterini seç, arenayı değiştir, START.
- **Oyun**: Yukarıdan düşen Guguklar yere çarpınca patlar (yerde kırmızı gölge nereye düşeceğini gösterir). ◀ ▶ ile koş, JUMP (çift zıplama) ile patlamadan kaç. 3 canın var; vurulunca kısa süre dokunulmazsın.
- **Zorluk**: Süre ilerledikçe düşme sıklığı artar, hız artar, 35. saniyeden sonra ikili düşüşler başlar. Her 10 sn = 1 WAVE.
- **Shield 🛡**: 14-22 sn'de bir yukarıdan düşer; alınca bir vuruşu engeller (14 sn geçerli, ekranda sayaç).
- **Skor** = süre×10 + kaçılan patlama×5. **En iyi skor** (ve hangi Guguk ile yapıldığı) Profile'da ve ana menüde görünür.
- **Zafer**: 60 sn hayatta kal → kupa kazan, istersen devam edip skoru yükselt.
- **Kupa**: İlk zafer 10 kupa, ardışık her zafer +1 (6. zaferde 15 olur, sonrası 15). Kupalar **her Guguk için ayrı** tutulur, kazanma serisi de Guguk başına. 60 sn dolmadan ölmek/Leave yapmak o Guguk'un serisini sıfırlar (kupa düşmez).
- **Kupa görünümü**: Ana menü sol üstte 🏆 toplam (dokununca ALL TROPHIES), Profile'da toplam + TROPHIES butonu + istatistik listesi, Dodge ekranında seçili Guguk'un kupası/serisi, ALL TROPHIES ekranında tüm Gugukların kupası ayrı ayrı.
- **Ödül**: Run sonunda coin (skora göre, zaferde +30) ve XP.
- **Kayıt**: `sv.dg` altında (`best`, `bt`, `bg`, `runs`, `wins`, `dodged`, `tr` = Guguk başına kupa, `ws` = Guguk başına seri). Eski kayıtlar bozulmaz.
- Test: Node'da sahte tarayıcı ortamında menü/profil/kupa ekranları çizildi, bot oynatıldı, zafer→10,11,12,13,14,15,15 kupa, kayıpta seri sıfırlanması ve shield'in vuruşu engellemesi doğrulandı. Gerçek telefonda dokunmatik hissi test edilmedi.

## 9. Güncelleme: round kazanan ismi, yeni Guguklar, New Year Guguk, Gem Shop
- **Round sonu yazısı**: Round'u biz kazanırsak artık Guguk türü yerine **profil ismimiz** yazar (örn. `Ayşe wins the round!`). Rakip (CPU) kazanırsa yine onun türü yazılır. LAN PvP'de iki oyuncunun da kendi ismi görünür.
- **Pixel Guguk** (Shop, 1300 coin): bloklu/pikselli görünüm, özel saldırı **Pixel Burst** (5 hızlı kare piksel mermisi).
- **Explosive Guguk** (Shop, 2200 coin): kafasında dinamit, özel saldırı **Mega Blast** (rakibe doğru atılan 2 bomba; yere veya rakibe çarpınca alan hasarı verir ve yakar).
- **New Year Guguk** (15000 coin): sadece **31 Aralık ve 1 Ocak**'ta Shop'ta görünür ve alınabilir (oyun cihazın takvimine bakar). Bir kez alınca sonsuza kadar sende kalır, her zaman seçebilirsin. Özel saldırı **Midnight Fireworks** (rakibin üstüne 5 renkli havai fişek yağar). Altın kutudan veya Mystery Guguk biletinden çıkmaz. O iki günde menüde bildirim, Shop'ta bant çıkar.
- **Gem Shop** (Rewards ekranından veya Shop'taki 💎 Gem Shop butonundan): artık 14 ürün — Wood Box (x1/x5), Silver Key (x1/x3), Golden Key (x1/x2), Mastery Tonic / Mega Tonic, Coin Pouch (+500) / Coin Chest (+3000), XP Potion (+400 XP), **Mystery Guguk** (sahip olmadığın rastgele bir Guguk), unvanlar **Gem Lord** ve **Diamond Beak**. 2 sayfa.
- Test: JS Node'da çalıştırıldı (tarih taklidi ile 31 Aralık / 1 Ocak / diğer günler, satın alma, gem ürünleri, yeni özel saldırıların hasarı, isim yazısı) — hepsi geçti. Gerçek telefonda görsel kontrol yapılmadı.

## 8. Yeni güncelleme: Training Mode + güçlendirilmiş Guguk Master
- **TRAINING** (ana menü, MASTERY'nin altı): **Tüm** Gugukleri (mağazada satılanlar, sadece düşman olanlar, New Year Guguk ve Guguk Master dahil) hem kendin hem rakip olarak seçip deneyebilirsin. Ayarlar: rakip davranışı (karşılık verir / hareketsiz / hep blok), CPU seviyesi, arena, sonsuz enerji. Süre sınırı yok, K.O. sonrası raund yeniden başlar. Ödül, XP, istatistik ve başarım ilerlemesi **verilmez** (farm yapılamaz). Çıkınca seçili Guguk'un eski (sahip olduğun) haline döner.
- **Guguk Master (FINAL)**: Can 560→780, hasar x1.6→x1.7, hız 330→350, enerji yenilenmesi 12→20 (daha sık special). Daha hızlı tepki, çok daha sık blok, uçan mermilerden zıplayarak kaçma, daha agresif saldırı. 2. ve 3. fazda **Void Rain** (gökten mor mermi yağmuru), faz geçişinde kalkan + %5 can + şok dalgası, faz başına hasar direnci (%10 / %18) ve sersemletme/geri savrulma direnci.
- Test: Playwright ile tüm ekranlar ve modlar hatasız açıldı; Training'de istatistik artmadığı doğrulandı. Master'ı yapay zekâ botlarıyla denedim: eskisinden belirgin şekilde zor. Çok sert gelirse `index.html` içinde Guguk Master satırındaki `hp`/`dmg` değerini düşürebilirsin.

## 10. Güncelleme: Cat Guguk, Black Hole Guguk + küçük iyileştirmeler
- **Cat Guguk** (Shop, 1900 coin): hızlı ve çevik. Özel saldırı **Claw Flurry** (3 hızlı pençe mermisi + kısa süre hız artışı).
- **Black Hole Guguk** (Shop, **40000 coin** – New Year Guguk'tan (15000) bile pahalı): oyundaki en güçlü Guguk (HP 285, DMG x1.85). Özel saldırı **Event Horizon**: rakibi içine çeken kara delik, temas edene sürekli hasar verir, sonunda büyük bir patlama yapar. Kutu / Mystery Guguk'tan çıkmaz, sadece Shop'tan alınır. Select ekranında LEGENDARY etiketi görünür.
- **Küçük iyileştirmeler**: uygulama arka plana alınınca oyun otomatik kaydeder ve (PvP hariç) maçı/Dodge'u duraklatır; yetersiz coin mesajı artık eksik miktarı gösterir; Shop'ta Black Hole Guguk bandı.
- Yeni Guguklar listenin sonuna eklendi, eski kayıtlar ve seviyeler etkilenmez. Tüm yazılar İngilizce kaldı.

## 11. Güncelleme: Rarity (nadirlik) + Guguk başına Upgrade (Lv 1-15)
- **Rarity**: Oynanabilir (mağazada satılan / bizde olan) her Guguka nadirlik eklendi: **COMMON** (Classic, Ninja, Tank, Mage, Ice, Fire, Thunder, Soil, Wind, Samurai, Poison, Sakura), **RARE** (Guguktung, Golden, Lava, Ocean, Pirate, Dragon, Pixel, Shadow, Robot), **MYTHIC** (Vampire, Crystal, Cat, Explosive, Cosmic, Angel), **LEGENDARY** (New Year, Black Hole). Shop kartlarında, Choose Guguk ekranında ve Upgrades sekmesinde renkli çerçeve + etiket olarak görünür. Değiştirmek için `index.html` içindeki `RMAP` listesini düzenle.
- **Upgrades artık her Guguk için ayrı**: Shop → UPGRADES sekmesinde sahip olduğun her Guguk kendi kartında, **15 seviyeye** kadar ayrı yükseltilir. Her seviye: +%3 HP, +%3 DMG, +%1 SPD, +%2 coin ödülü (o Guguk ile oynarken). Lv 15'te +%45 HP, +%45 DMG, +%15 SPD, +%30 coin.
- **Fiyat** nadirliğe göre: temel fiyat Common 100 / Rare 200 / Mythic 400 / Legendary 800, her seviyede x1.25.
- PvP, Training ve düşmanlarda upgrade bonusu yine uygulanmaz (eskisi gibi).
- **Eski kayıtlar**: Eski genel upgrade'lere (Vitality/Power/Agility/Fortune) harcanan coinler ilk açılışta **tamamen iade edilir** ve sayaçlar sıfırlanır (`sv.gm` bayrağı ile bir kez). Yeni kayıt alanı: `sv.gu` = {Guguk adı: seviye}.
- Test: Playwright ile açıldı; eski kayıt iadesi, satın alma, MAX durumu, HP/coin çarpanları (Lv 15 → HP x1.45, coin x1.3) ve tüm menü ekranları hatasız çalıştı. Tüm yazılar İngilizce kaldı.

## 7. Yeni eklenen temel özellikler
- **HOW TO PLAY (❓)**: Ana menünün sağ altındaki ❓ düğmesi. Kontroller (dokunmatik + klavye) ve ipuçları. **İlk açılışta otomatik** gösterilir.
- **Kayıt yedekleme (Settings)**: `EXPORT SAVE` (kayıt kodunu kopyalar/gösterir), `IMPORT SAVE` (kodu yapıştır → ilerleme geri yüklenir), `RESET PROGRESS` ("RESET" yazarak onaylanır).
- **Daha güvenli kayıt**: Her kayıtta bir önceki kayıt `guguk_save_v2_bak` olarak saklanır; ana kayıt bozulursa oyun otomatik yedeği yükler. Kayıt anahtarı (`guguk_save_v2`) aynı, eski kayıtlar etkilenmez.
- Test: Node'da stub'larla ekranlar çalıştırıldı (ilk açılış yönlendirmesi, Help, Settings, yedek dosya). Gerçek telefonda `askText` penceresiyle export/import denenmedi.

## 12. Hesap sistemi (Firebase)
- Email + şifre ile hesap, Firestore'da bulut kayıt, otomatik senkron, çakışma penceresi, misafir modu aynen devam. Kurulum: **`ACCOUNT_SETUP.md`** (Firebase'de proje aç → Email/Password'ü aç → Firestore + `firestore.rules` → `index.html` içindeki `FIREBASE_CONFIG`'e `apiKey` ve `projectId` yaz).
- Ana menüde sağ altta ☁ ikonu, ayrıca Settings → ACCOUNT. SDK yok, REST kullanır; Android WebView'da da çalışır (`MainActivity.kt`'ye `allowUniversalAccessFromFileURLs` eklendi).
- Gerçek Firebase projesiyle denenmedi (ağ yok); sahte sunucuyla test edildi.

## 13. Güncelleme: Arkadaş sistemi + diğer oyuncuların profilleri
- **Gereksinim**: Firebase hesabıyla giriş yapmış olmak. **Zorunlu adım:** `firestore.rules` dosyasının yeni halini Firebase konsolunda *Firestore → Rules* kısmına yapıştırıp **Publish** et (yoksa "Cloud access denied" hatası çıkar). Ayrıntılar: `ACCOUNT_SETUP.md` → "Friends system".
- **Giriş**: Ana menüde sağ altta 👥 (bekleyen istek varsa kırmızı rozet) veya Profile → 👥 FRIENDS.
- **Herkese açık profil (isteğe bağlı)**: İlk açılışta CREATE PUBLIC PROFILE. İsim, seviye, unvan, avatar, istatistikler ve sahip olunan Guguklar görünür; e-posta ve kayıt dosyası asla paylaşılmaz. HIDE MY PROFILE ile silinir.
- **Arkadaş ekleme**: 6 haneli **arkadaş kodu** (COPY CODE), kod girerek ya da **isimle arama**. Her ikisi de önce o oyuncunun profilini açar, orada ADD FRIEND'e basılır.
- **Sekmeler**: FRIENDS (çevrimiçi durumu, profile giriş), REQUESTS (kabul / reddet / iptal), ADD FRIEND.
- **Oyuncu profili**: tüm istatistikler, mastery, kupa, Dodge rekoru ve nadirliğe göre Guguk koleksiyonu; arkadaşlıktan çıkarma / kabul / reddet düğmeleri.
- **LAN lobisi**: iki oyuncu da giriş yapmışsa rakibin kartında 👤 PROFILE düğmesi çıkar.
- **Test**: sahte (mock) Firebase sunucusu ve iki sanal oyuncuyla Playwright'ta denendi (kod oluşturma, istek, kabul, liste, profil, isim arama, silme, gizleme). **Gerçek güvenlik kuralları ve gerçek telefon test edilmedi**: kuralları yayınladıktan sonra iki hesapla bir deneme yap.
- Sınırlar: en fazla 50 arkadaş; sohbet / engelleme / maça davet yok; istatistikler istemciden yazıldığı için hile yapılabilir.

## 14. Güncelleme: 7 yeni Guguk, yeni başarımlar ve görevler
- **Yeni Gugukler (Shop)**: Candy (480, COMMON), Jungle (520, COMMON), Neon (1650, RARE), Storm (3200, MYTHIC), Phoenix (4300, MYTHIC), Frost Queen (4600, MYTHIC), Royal (12000, LEGENDARY). Hepsi mevcut özel saldırıları kullanır (Sugar Storm, Vine Smash, Neon Beam, Tempest Call, Rebirth Flames, Absolute Zero, Royal Decree), kutu/Mystery Guguk havuzuna otomatik girer, upgrade (Lv 1-15), mastery ve Training'de çalışır.
- **Yeni başarımlar**: Duelist (maç sayısı), Dodge Runner (Dodge zaferleri), Nimble Feet (kaçılan patlamalar), Pro Rank (oyuncu seviyesi). **Collector** başarımına 32 ve 36 Guguk kademeleri eklendi.
- **Yeni günlük görev türü**: "Earn % coins".
- Eski kayıtlar etkilenmez; yeni Gugukler listenin sonuna eklendi.
- Test: Playwright ile tüm ekranlar ve 7 yeni Guguk ile maç başlatma hatasız çalıştı. Gerçek telefonda test edilmedi.

## 8. Yeni özellikler (v4)
- **Lucky Wheel 🎡** (ana menü sol alt): günde 1 bedava çevirme, fazlası 12 elmas. Ödüller: coin, elmas, Wood Box, Silver/Golden Key, 3000 coin jackpot. Ödül çevirme başlarken kaydedilir (sekmeyi kapatsan da kaybolmaz).
- **Daily Challenge** (ana menü): her gün tarihe göre sabit bir boss + modifier. İlk galibiyette 500 coin + Silver Box + Silver Key + 3 elmas. Tekrar oynamak sadece 25 coin verir.
- **Parry**: Blok tuşuna vuruş inmeden hemen önce (≈0.16 sn) basarsan darbe sıfırlanır, rakip 0.8 sn sersemler, +20 enerji. (PvP'de kapalı, adil maç.)
- **Hit-stop**: güçlü vuruşlarda ve parry'de çok kısa donma (his/etki). PvP'de kapalı.
- **Combo sayacı**: 2+ vuruşta ekranda "X HIT COMBO" ve ek hasar yüzdesi görünür.
- **Win streak bonusu**: üst üste galibiyet başına +%5 coin (en fazla +%50); kayıp seriyi sıfırlar.
- **Yeni başarımlar**: Parry Master, Lucky Spinner, Daily Hero. Help ekranına parry ipucu eklendi.
- Kayıt anahtarı aynı (`guguk_save_v2`); yeni alanlar eski kayıtlarla uyumlu. Android/Kotlin dosyalarına dokunulmadı.


## 15. Güncelleme: GUGUK CLUB (bağımlılık yapan döngüler)
Ana menüde sol altta 🎁 düğmesi (🎡'in yanında; yapılacak iş varsa kırmızı rozet). İçinde 4 sekme:
- **SEASON PASS**: Aylık sezon, 40 kademe (kademe başı 100 sezon XP). XP kaynağı: her maç, günlük görev, başarım, haftalık görev (oyundaki tüm `addXp` çağrıları). Her kademede coin; 3'ün katlarında Wood Box, 5'in katlarında Silver Box + elmas, 10'un katlarında Golden Box + Silver Key; 40. kademede 4000 coin + 2 Golden Key + 40 elmas + "Season Champion" unvanı. Ay bitince alınmamış ödüller otomatik verilir, sezon sıfırlanır.
- **GUGUK NEST**: Boşta gelir. Seviye 1-10; dakikada 3×seviye coin, 8-13 saat depolama. Oyun kapalıyken de çalışır (zaman damgası ile). Collect / Upgrade. Menüye girince yuva ≥%25 doluysa bildirim çıkar.
- **WEEKLY**: Her hafta (Pazartesi, UTC) 4 görev (8 türden seçilir, herkes için aynı hafta tohumu). Görev başına coin + elmas + 100 sezon XP; 4'ü bitince **Mega Chest** (Golden Box + Golden Key + 20 elmas + 300 XP).
- **LUCKY CRATE**: Her 5 maçta (kazan/kaybet, dodge dahil) otomatik Lucky Crate (coin/elmas/kutu/anahtar). **Daily Play Goal**: günde 10 maç → Silver Box + 5 elmas.
- Teknik: `index.html` içine ayrı bir `<script>` bloğu eklendi (üstünde "GUGUK CLUB" yorumu); `addXp` sarmalandı; ana döngüye `club:window.drawClub` ve menüye 🎁 düğmesi eklendi. Veri `sv.club` altında, kayıt anahtarı aynı (`guguk_save_v2`), eski kayıtlar sorunsuz açılır. Sunucu/Kotlin dosyalarına dokunulmadı.
- Test: Playwright ile 4 sekme, gerçek tıklamalarla toplama/yükseltme/talep, kayıt kalıcılığı, eski kayıt uyumu, 5 maçta crate ve 10 maçta günlük hedef doğrulandı. Gerçek telefonda denenmedi. Not: yuva süresi cihaz saatine dayanır (saati ileri alarak hile mümkün, üst sınır depolama kapasitesidir).


## 16. Güncelleme: GUGUK HUB (oyuncuyu geri getiren yeni döngüler)
Ana menüde sol altta 🔥 düğmesi (🎡 ve 🎁'in yanında; yapılacak iş varsa kırmızı rozet). İçinde 4 sekme:
- **EXPEDITIONS**: 3 slot (oyuncu Lv 1 / 3 / 7'de açılır). Sahip olduğun bir Gugukçuğu 30 dk / 2 sa / 6 sa / 12 sa'lik göreve yolla; süre bitince COLLECT ile coin + kutu/anahtar/elmas + XP + Mastery XP al. **Oyun kapalıyken de ilerler** (zaman damgası). Daha nadir Guguk ve yüksek Mastery = daha büyük ödül (Common x1, Rare x1.3, Mythic x1.7, Legendary x2.5, Mastery başına +%4). %4 şansla "LUCKY FIND" (3 kat coin). SPEED UP ile elmasla hemen bitirilebilir (30 dk = 1 elmas).
- **DAILY DEALS**: Her gece yarısı yenilenir. Ücretsiz günlük hediye, **-%35 Guguk fırsatı** (sahip olmadığın, satın alınabilir rastgele bir Guguk) ve Gem Shop'un yaklaşık **yarı fiyatına** 4 ürün (her biri günde 1 kez). Fırsatlar tarihe göre sabit tohumdan gelir: aynı gün herkeste aynı.
- **ALBUM**: Koleksiyon kilometre taşları (3/6/10/15/20/25/30/35 Guguk), her nadirlik seti için bonus + unvan (Common Collector, Rare Hunter, Mythic Seeker, Legend Keeper) ve hepsini toplayana büyük **Completionist** ödülü. Tüm Gugukların kilitli/açık ızgarası görünür ("hepsini topla" hissi).
- **WIN STREAK**: Üst üste galibiyet merdiveni (3/5/7/10/15/20 galibiyet, sonra her 5'te bir) ödülleri otomatik verilir. **Streak Shield**: Günde 1 kez, 2+ galibiyet serisini tek bir yenilgiden korur. Giriş serisi ve sıradaki giriş bonusu günü de burada.
- **Comeback hediyesi**: 36 saatten uzun süre uzak kalırsan geri dönüşte hediye (her gün için coin + elmas, 4+ günde Silver Box).
- **NEXT GOAL şeridi** (ana menü, "Hit and block..." yazısının yerinde): Bitirmeye en yakın hedefi (günlük görev, haftalık görev, başarım, album, günlük oyun hedefi) ilerleme çubuğuyla gösterir; dokununca ilgili ekran açılır. Alınmayı bekleyen ödül veya dönen expedition varsa onu öne çıkarır.
- Teknik: `index.html` sonuna ayrı bir `<script>` bloğu ("GUGUK HUB") eklendi; veri `sv.plus` altında, kayıt anahtarı aynı (`guguk_save_v2`), eski kayıtlar sorunsuz açılır. Ana kodda sadece 3 küçük değişiklik: menüye 🔥 düğmesi, Next Goal şeridi, ana döngüye `hub` ekranı. Kotlin/sunucu dosyalarına dokunulmadı.
- Test: Playwright (Chromium) ile gerçek tıklamalarla: expedition başlat/topla/hızlandır, günlük hediye, Gem fırsatı (çift alım engeli), Guguk fırsatı, album ödülü, galibiyet serisi ve Shield, Comeback hediyesi, eski kayıt (sv.plus yok) uyumu, tüm sekmelerin görüntüsü — hatasız. Gerçek telefonda dokunmatik hissi test edilmedi. Not: Expedition/Comeback cihaz saatine dayanır (saati ileri alarak hile mümkün).


## 17. LAN multiplayer düzeltmesi
- Android LAN sunucusu, oda keşfe açıldıktan sonra host WebSocket'i bağlanmadan gelen misafir bağlantısını artık hemen reddetmez; misafiri bekletir ve host bağlanınca iki tarafa da eşleşme bildirimi gönderir.
- Yerel IP seçiminde Wi-Fi arayüzlerine öncelik verilir; VPN/tünel arayüzlerinin yanlış IP olarak gösterilmesi önlenir.
- Multicast kilidi tekrar tekrar acquire edilmez.
- Not: Kotlin değişiklikleri bu ortamda Android SDK/Gradle projesi bulunmadığından gerçek cihazda derlenip çalıştırılamadı. Node tabanlı PC relay ayrıca kontrol edildi.


## 18. Güncelleme: GUGUK ENDGAME (daha zor dünya + bitirenlere yeni içerik)
Ana menüde sol altta 👑 düğmesi (🎡 🎁 🔥'in yanında). 5 sekme: ABYSS, RELICS, ASCENSION, SHARD SHOP, DIFFICULTY.

**Her şeyi zorlaştıran küçük değişiklikler**
- **World Difficulty**: Standard / **Challenging (varsayılan)** / Brutal / Nightmare. CPU'ya karşı tüm maçlarda düşman HP/hasar artar (Challenging +%15 / +%10, Brutal +%35 / +%25, Nightmare +%60 / +%45), Guguk fiyatları yükselir (x1.2 / x1.4 / x1.65), ödül bonusu verilir (+%5 / +%20 / +%45). LAN PvP ve Training etkilenmez. Eski zorluk için STANDARD seç.
- **Elite düşmanlar**: Campaign, Valley, Quick Fight ve Tower normal katlarında rastgele (%10 + zorluk başına %4) altın auralı Elite çıkar: +%30 HP, +%15 hasar, +%50 coin, Shard ve nadiren Relic düşürür.
- **Daha uzun başarım merdivenleri**: Eski başarımlara yeni üst kademeler eklendi (Champion 3000/10000, Tycoon 25M, Tower 150/200, Pro Rank 60/80 ...). Hepsini bitirmiş eski kayıtlar yeni kademeleri alabilir. 5 yeni başarım: Abyss Diver, Relic Collector, Ascended, Elite Hunter, Nightmare Slayer.

**Bitirdikten sonra yapılacaklar**
- **The Abyss** (tüm Campaign bitince açılır): sonsuz iniş. Her 5. derinlik Elite, her 10. Boss; düşman her derinlikte güçlenir. Ölürsen koşu biter. Her 10 derinlikte checkpoint (11, 21, 31 ...). Milestone ödülleri (5, 10, 15 ... 100+), unvanlar: Abyss Walker / Lord / Sovereign. Ödül: coin, XP, **Abyss Shard**, Relic.
- **Relics**: 8 çeşit (hasar, HP, can çalma, coin, enerji, hasar azaltma, Shard bonusu, Phoenix Ash = ölümcül vuruştan kurtulma). Seviye 1-5 (aynısı gelirse seviye atlar, Shard ile de yükseltilir). 2 slot, Abyss derinlik 30'da 3. slot.
- **Ascension**: Mastery 10 olan Guguk 5 yıldıza kadar yükselir: yıldız başına +%3 HP/hasar, +%2 coin. Büyük coin + elmas harcama alanı.
- **Shard Shop**: Relic Crate, Silver/Golden set, Mastery Tonic, elmas, coin, "Shard Baron" unvanı.
- Teknik: `index.html` sonuna ayrı `<script>` bloğu ("GUGUK ENDGAME"); veri `sv.eg` altında, kayıt anahtarı aynı (`guguk_save_v2`). Ana kodda küçük değişiklikler: 👑 menü düğmesi, `endg` ekranı, sonuç ekranına Abyss metin/düğmeleri, `leaveFight`/`pickDone` için `abyss` modu. `F.reset/hit/draw`, `startRound`, `endMatch`, `leaveFight` sarmalandı.
- Test: Playwright ile Abyss kazanma/kaybetme/terk etme, Elite, zorluk fiyatları, Ascension, Relic, PvP'nin etkilenmemesi hatasız doğrulandı. Gerçek telefonda denenmedi.
