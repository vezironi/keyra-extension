# Extension: Keyra hesabı ve app görünümü (tasarım)

Durum: sohbette onaylandı (2026-12-15). "Karar (bizim)" yazan satırlar onaydan sonra eklendi.

## Amaç

Extension, masaüstü app açık veya kurulu olmasa da Keyra hesabıyla kendi başına çalışsın ve app ile aynı ürün gibi görünsün.

## Yaklaşımlar

| Yaklaşım | Artısı | Eksisi |
|---|---|---|
| **A. Hesaba doğrudan giriş, app bağlantısı da kalır (seçilen)** | App'siz çalışır; yerel kasa kullananlar etkilenmez | Şifreleme ve senkronizasyon extension'a eklenir |
| B. Yalnızca app bağlantısı, hesap bilgisi gösterilir | Küçük iş | App hep açık olmalı |

A seçildi, çünkü amaç app'ten bağımsız çalışmak.

## Davranış

- **İlk açılış:** "Keyra hesabınla giriş yap" veya "Bilgisayardaki app'e bağlan". Zaten eşleşmiş kullanıcılar app modunda, bir şey yapmadan devam eder. Aynı anda tek mod etkindir.
- **Giriş:** E-posta, ana parola, gerekirse 6 haneli 2FA kodu. Sunucu adresi "Gelişmiş" altında; varsayılan `https://api.keyra.live`.
- **Kapsam dışı:** Kayıt, kurtarma, hesap silme, 2FA yönetimi, ek dosyalar ve kasa öğesi düzenleme ekranı. Bunlar app'te kalır.
- **Kilit:** Tarayıcı kapanınca veya süre dolunca. Karar (bizim): süre 5 / 10 / 30 / 60 dakika ya da "tarayıcı kapanınca"; varsayılan app'teki gibi 10 dakika. Otomatik rozet ve sayfa sorguları süreyi uzatmaz.
- **Kasa:** Arama, doldurma, kaydetme ve güncelleme app'siz ve çevrimdışı çalışır; bekleyen değişiklikler bağlantı gelince gönderilir.
- **Oturum sona ererse** (parola değişti, cihaz çıkarıldı): yerel kasa açılmaya devam eder, "Yeniden giriş yap" gösterilir.
- **Çıkış:** Yerel veri silinir. Gönderilmemiş değişiklik varsa önce uyarılır.

## Güvenlik

- Ana parola hiç saklanmaz; ondan türeyen anahtarlar diske yazılmaz. Tek istisna: 2FA kodu beklenirken sarma anahtarı en fazla 5 dakika tarayıcı belleğinde durur.
- Diskte yalnızca şifreli kayıtlar, sarılmış kasa anahtarı, KDF bilgisi, e-posta, sunucu adresi ve kasa anahtarıyla şifrelenmiş refresh token durur.
- Kasa anahtarı ve access token yalnızca `chrome.storage.session` içinde, sayfalara kapalı olarak tutulur.
- Sayfalara bugünkü kuralla yalnızca o siteyle eşleşen girişler verilir.
- Sunucunun verdiği KDF değerleri `m 65536..1048576`, `t 3..10`, `p = 1` dışındaysa giriş reddedilir.
- Sunucu adresi `https://` olmalı; `http://` yalnızca `localhost` ve `127.0.0.1` için.

## Görünüm

App'in renkleri (`keyra-app/src/index.css`), Inter fontu, asma kilit logosu, renkli kategori ikonları, gri zemin üstünde beyaz kartlar, açık ve koyu tema. Popup'ın altında avatar, e-posta, senkronizasyon durumu ve çıkış menüsü.

Sınır: Sayfa içi menü ve kaydetme penceresi Inter dosyasını yüklemez, cihazda varsa onu, yoksa sistem fontunu kullanır. Fontu sayfaya yüklemek, sitelerin Keyra kullanıldığını anlamasını kolaylaştırırdı.

## Dokümanlar

"Bulut yok, yalnızca app ile konuşur" ifadeleri README'de ve `_locales` metinlerinde düzeltilir. Mağaza ve AMO için yeni metin hazırlanır; mağazaya yükleme ayrıca onay ister.

## Uygulayıcıya kalan

Dosya içi yapı ve animasyon gibi küçük görsel ayrıntılar.
