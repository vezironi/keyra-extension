# Store listing

Texts and answers for the Chrome Web Store, Edge Add-ons and Firefox Add-ons (AMO), for version 0.2.0. Keep them in step with the README. English first, Turkish below.

Nothing here is submitted automatically. Before submitting:

- Both stores need the address of a published privacy policy. The notice in `keyra-server/legal` is still a draft awaiting legal review, and it does not cover the extension's app mode. **Privacy policy URL: to be added.**
- Version 0.2.0 has not been tried in Firefox yet. Do that before an AMO submission.
- Tell the reviewers how to sign in: a test account on the server, with its email and master password, entered in the store's private notes and not here.
- The five images are `docs/screenshots/keyra-screenshot-1.png` to `-5.png` (1280x800). Their texts are in English.

## English

### Short description

The manifest's description, at most 132 characters:

> Autofill, login saving and a password generator for your Keyra vault. Works with a Keyra account or the desktop app.

### Full description

> Keyra fills your logins, saves new ones and creates strong passwords, right on the page.
>
> TWO WAYS TO USE IT
> • Keyra account: sign in and use your vault without the desktop app. It syncs across your devices, end-to-end encrypted, and also opens offline.
> • Keyra app: connect to the app running on your computer. Logins come from the app over the local address 127.0.0.1.
>
> WHAT IT DOES
> • Fills usernames, passwords and two-step codes, also on two-step sign-in pages
> • Offers to save a login when you sign in or sign up, and to update a changed password
> • Generates passwords and PINs and fills them into sign-up forms
> • Searches logins, cards and identities from the toolbar
> • Fills payment and address forms
> • Keyboard shortcuts and a right-click menu
> • English and Turkish
>
> PRIVACY
> • With an account, your vault is encrypted in your browser before it is sent. The server can't read its contents and never gets your master password.
> • The server does see your email address, your devices' names, IP address, and the size, number and change times of your encrypted records.
> • The hosted server uses outside providers for hosting, the database, abuse limits and email. They may process this data abroad; the email provider gets your address and the messages. The privacy policy lists them.
> • With the app, you approve the connection with a matching code, and the extension stores no copy of your vault.
> • No ads, no analytics, no sale of data.
>
> GOOD TO KNOW
> You need a Keyra account or the Keyra desktop app. Accounts are created and recovered in the app, which is also where you edit items and manage attachments and two-step verification. Nobody can reset a forgotten master password; the recovery kit from the app is the only way back.

### What's new in 0.2.0

> • Sign in with your Keyra account and use the extension without the desktop app
> • End-to-end encrypted sync, with offline access and two-step sign-in
> • Auto-lock after 5, 10, 30 or 60 minutes, or when the browser closes
> • New look that matches the Keyra app, in light and dark
> • A pending connection to the app can be cancelled
>
> Browsers already connected to the app keep working as before.

### Single purpose (Chrome Web Store)

> Keyra is a password manager: it fills, saves and generates the credentials, cards and addresses of the user's own Keyra vault on websites.

### Permission justifications

| Permission | Justification |
|---|---|
| `storage` | Stores settings, the pairing with the desktop app, and the signed-in account with its encrypted data. While unlocked, the vault key is kept in `storage.session`, in memory only and closed to web pages. The last 20 generated passwords are kept there too, also while locked, until the user clears them, signs out of the account or closes the browser. |
| `alarms` | Locks the vault after the chosen time, syncs about every 5 minutes while the vault is unlocked, and drops a sign-in whose two-step code was not entered within 5 minutes. |
| `tabs` | Reads the active tab's address to find the logins for that site, show their number on the badge and fill them. |
| `webNavigation` | Lists a tab's frames, so that a login is filled only in frames of the same site, and card fields in payment frames are found. |
| `contextMenus` | Adds "Fill login" and "Generate a strong password" to the right-click menu. |
| `clipboardWrite` | Copies a username, password, card number or verification code, when the user presses copy or after a fill or generated password. |
| `favicon` | Shows the site icons the browser already has next to logins in the popup. |
| Host `http://127.0.0.1:47390/*` | Connects to the Keyra desktop app on the same computer. |
| Hosts `http://*/*`, `https://*/*` and the content script | A password manager has to work on any site the user signs in to: it detects login, card and address fields, shows its menu, fills, and offers to save. It also reaches the Keyra server, whose address the user can change to their own. |
| Remote code | None. All code, including the cryptography, is in the package. |

### Data use: Chrome Web Store

Tick these under "What user data do you plan to collect":

| Category | Answer | Why |
|---|---|---|
| Personally identifiable information | Yes | The account's email address is sent to the Keyra server. Names and addresses from the vault are filled into pages the user chooses. The server also stores the last IP address of each device; its cleanup removes it after 30 days without use. Providers process this data for the server. |
| Authentication information | Yes | Logins are saved and filled. They go to the desktop app on the same computer, or encrypted to the Keyra server. Signing in sends a key made from the master password, never the password. |
| Financial and payment information | Yes | Cards from the vault are filled into pages the user chooses. They reach the Keyra server only as ciphertext. |
| Web history | Yes | In app mode the address of the current page is sent to the app on the same computer to find its logins. It is not sent to the Keyra server, and no history is kept. |
| Location | No | The IP address is kept for sessions and abuse limits, not to locate anyone. |
| User activity | No | Clicks, scrolling and keystrokes are not recorded. What is entered in login fields is read when a form is submitted, to offer saving; it is covered above. |
| Website content | No | The page is inspected in the browser to find fields; its content is not sent anywhere. |
| Health information, personal communications | No | |

#### Sharing with third parties

The extension sends data only to the desktop app or the Keyra server. The hosted server at `api.keyra.live` uses outside providers for hosting, the database, rate limiting and email. They hold the email address, IP addresses, device names and record metadata, and vault contents only as ciphertext. The email provider gets the address and the message, such as a verification code or the name of a new device. Processing may take place outside Türkiye and the European Economic Area.

Answer "yes" wherever a form asks whether data is shared with or processed by service providers. Name them only in the privacy policy, and check the list against the deployment before publishing it: the draft in `keyra-server/legal` names Vercel, Neon, Upstash and Resend, but the server can also run with others.

The three certifications can be made, if the operator confirms that the providers only process data for the service: data is not sold, not used for anything unrelated to the single purpose, and not used for creditworthiness or lending.

### Data use: AMO

`data_collection_permissions.required` in the manifest:

| Value | Why |
|---|---|
| `authenticationInfo` | Usernames and passwords go to the desktop app, or as ciphertext to the Keyra server; signing in sends a key made from the master password and the two-step code. |
| `browsingActivity` | In app mode the address of the current page goes to the desktop app to find its logins. Account mode looks them up in the browser. |
| `financialAndPaymentInfo` | Cards are filled into pages the user chooses. |
| `personallyIdentifyingInfo` | The email address goes to the Keyra server and its email provider; identity details are filled into pages the user chooses. |

Version 0.1.0 declared `websiteActivity` for the page address. Mozilla uses that name for clicks, scrolling and typing, and `browsingActivity` for addresses, so 0.2.0 declares the latter.

The name of a signed-in device contains the browser and the operating system, for example "Keyra extension · Firefox · Windows". Mozilla's `technicalAndInteraction` covers such data, but it can only be declared as optional, and the extension has no switch for it. Mention it in the privacy policy and in the notes to the reviewers.

Notes to the reviewers:

> No build step: the package is the source. `src/vendor` holds unmodified files of @noble/hashes 2.5.0 and @noble/ciphers 2.5.0 (MIT), listed with their SHA-256 values in `src/vendor/README.md`. Every `innerHTML` assignment takes our own static markup; vault and page data go through `textContent`.

## Türkçe

### Kısa açıklama

Manifest'teki açıklama, en çok 132 karakter:

> Keyra kasan için otomatik doldurma, giriş kaydetme ve parola üretici. Keyra hesabınla veya masaüstü uygulamasıyla çalışır.

### Tam açıklama

> Keyra girişlerini doldurur, yenilerini kaydeder ve güçlü parolalar üretir; hepsi sayfanın üzerinde.
>
> İKİ KULLANIM YOLU
> • Keyra hesabı: Giriş yap, kasanı masaüstü uygulaması olmadan kullan. Kasan cihazların arasında uçtan uca şifreli olarak senkronize edilir, çevrimdışıyken de açılır.
> • Keyra uygulaması: Bilgisayarında çalışan uygulamaya bağlan. Girişler uygulamadan, 127.0.0.1 yerel adresi üzerinden gelir.
>
> NELER YAPAR
> • Kullanıcı adını, parolayı ve iki adımlı doğrulama kodunu doldurur; iki adımlı giriş sayfalarında da çalışır
> • Giriş yaptığında veya kaydolduğunda girişi kaydetmeyi, parola değiştiğinde güncellemeyi önerir
> • Parola ve PIN üretir, kayıt formlarına doldurur
> • Girişleri, kartları ve kimlikleri araç çubuğundan arar
> • Ödeme ve adres formlarını doldurur
> • Klavye kısayolları ve sağ tık menüsü
> • Türkçe ve İngilizce
>
> GİZLİLİK
> • Hesapla kullanırken kasan gönderilmeden önce tarayıcında şifrelenir. Sunucu içeriğini okuyamaz, ana parolan sunucuya hiç gitmez.
> • Sunucu e-posta adresini, cihazlarının adını, IP adresini ve şifreli kayıtlarının sayısını, boyutunu ve değişme zamanını görür.
> • Sunucu; barındırma, veritabanı, kötüye kullanım sınırları ve e-posta için dış hizmet sağlayıcılar kullanır. Bu verileri yurt dışında işleyebilirler; e-posta sağlayıcısı adresini ve gönderilen iletileri alır. Liste gizlilik politikasındadır.
> • Uygulamayla kullanırken bağlantıyı eşleşen bir kodla sen onaylarsın; eklenti kasanın bir kopyasını saklamaz.
> • Reklam yok, analiz yok, veri satışı yok.
>
> BİLMEN GEREKENLER
> Keyra hesabı veya Keyra masaüstü uygulaması gerekir. Hesap açma ve kurtarma uygulamada yapılır; kayıtları düzenleme, ek dosyalar ve iki adımlı doğrulama ayarları da oradadır. Unutulan ana parolayı kimse sıfırlayamaz; tek yol uygulamadan aldığın kurtarma kitidir.

### 0.2.0 sürümündeki yenilikler

> • Keyra hesabınla giriş yap, eklentiyi masaüstü uygulaması olmadan kullan
> • Uçtan uca şifreli senkronizasyon, çevrimdışı erişim ve iki adımlı giriş
> • 5, 10, 30 veya 60 dakika sonra ya da tarayıcı kapanınca otomatik kilit
> • Keyra uygulamasıyla aynı yeni görünüm, açık ve koyu tema
> • Uygulamaya bağlanma isteği beklerken iptal edilebilir
>
> Uygulamaya zaten bağlı olan tarayıcılar eskisi gibi çalışmaya devam eder.

### Tek amaç (Chrome Web Mağazası)

> Keyra bir parola yöneticisidir: kullanıcının kendi Keyra kasasındaki giriş, kart ve adres bilgilerini web sitelerinde doldurur, kaydeder ve yeni parola üretir.

### İzin gerekçeleri

| İzin | Gerekçe |
|---|---|
| `storage` | Ayarları, masaüstü uygulamasıyla eşleşmeyi ve giriş yapılmış hesabı şifreli verileriyle birlikte saklar. Kilit açıkken kasa anahtarı `storage.session` içinde, yalnızca bellekte ve web sayfalarına kapalı olarak durur. Üretilen son 20 parola da orada tutulur, kilitliyken de; kullanıcı listeyi temizleyince, hesaptan çıkınca veya tarayıcı kapanınca silinir. |
| `alarms` | Kasayı seçilen süre sonunda kilitler, kilit açıkken yaklaşık 5 dakikada bir senkronize eder ve iki adımlı doğrulama kodu 5 dakika içinde girilmeyen girişi iptal eder. |
| `tabs` | Etkin sekmenin adresini okuyarak o sitenin girişlerini bulur, sayısını simgede gösterir ve doldurur. |
| `webNavigation` | Sekmedeki çerçeveleri listeler; böylece giriş yalnızca aynı sitenin çerçevelerine doldurulur ve ödeme çerçevelerindeki kart alanları bulunur. |
| `contextMenus` | Sağ tık menüsüne giriş doldurma ve güçlü parola üretme seçeneklerini ekler. |
| `clipboardWrite` | Kullanıcı kopyala düğmesine bastığında ya da doldurma veya parola üretme sonrasında kullanıcı adı, parola, kart numarası veya doğrulama kodunu kopyalar. |
| `favicon` | Tarayıcıda zaten bulunan site simgelerini açılır penceredeki girişlerin yanında gösterir. |
| `http://127.0.0.1:47390/*` adresi | Aynı bilgisayardaki Keyra masaüstü uygulamasına bağlanır. |
| `http://*/*`, `https://*/*` adresleri ve içerik betiği | Parola yöneticisi, kullanıcının giriş yaptığı her sitede çalışmalıdır: giriş, kart ve adres alanlarını bulur, menüsünü gösterir, doldurur ve kaydetmeyi önerir. Adresi kullanıcı tarafından değiştirilebilen Keyra sunucusuna da bu izinle ulaşır. |
| Uzaktan kod | Yok. Şifreleme dahil tüm kod paketin içindedir. |

### Veri kullanımı: Chrome Web Mağazası

"Hangi kullanıcı verilerini toplamayı planlıyorsunuz" bölümünde:

| Kategori | Yanıt | Neden |
|---|---|---|
| Kimliği tanımlayabilecek bilgiler | Evet | Hesabın e-posta adresi Keyra sunucusuna gönderilir. Kasadaki ad ve adresler kullanıcının seçtiği sayfalara doldurulur. Sunucu her cihazın son IP adresini de saklar; cihaz 30 gün kullanılmazsa temizleme işi bunu siler. Hizmet sağlayıcılar bu verileri sunucu adına işler. |
| Kimlik doğrulama bilgileri | Evet | Girişler kaydedilir ve doldurulur. Aynı bilgisayardaki uygulamaya veya şifreli olarak Keyra sunucusuna gider. Hesaba girerken ana parola değil, ondan türetilen bir anahtar gönderilir. |
| Finansal bilgiler ve ödeme bilgileri | Evet | Kasadaki kartlar kullanıcının seçtiği sayfalara doldurulur. Keyra sunucusuna yalnızca şifreli olarak ulaşır. |
| Web geçmişi | Evet | Uygulama modunda geçerli sayfanın adresi, girişlerini bulmak için aynı bilgisayardaki uygulamaya gönderilir. Keyra sunucusuna gönderilmez, geçmiş tutulmaz. |
| Konum | Hayır | IP adresi oturumlar ve kötüye kullanım sınırları için tutulur, konum belirlemek için kullanılmaz. |
| Kullanıcı etkinliği | Hayır | Tıklama, kaydırma ve tuş vuruşları kaydedilmez. Giriş alanlarına yazılanlar, kaydetmeyi önermek için form gönderilirken okunur; yukarıda belirtilmiştir. |
| Web sitesi içeriği | Hayır | Sayfa, alanları bulmak için tarayıcıda incelenir; içeriği hiçbir yere gönderilmez. |
| Sağlık bilgileri, kişisel iletişimler | Hayır | |

#### Üçüncü taraflarla paylaşım

Eklenti verileri yalnızca masaüstü uygulamasına veya Keyra sunucusuna gönderir. `api.keyra.live` adresindeki sunucu; barındırma, veritabanı, istek sınırlama ve e-posta için dış hizmet sağlayıcılar kullanır. Bu sağlayıcılar e-posta adresini, IP adreslerini, cihaz adlarını ve kayıtların üst verilerini, kasa içeriğini ise yalnızca şifreli olarak tutar. E-posta sağlayıcısı adresi ve iletiyi alır; örneğin doğrulama kodunu veya yeni cihazın adını. Veriler Türkiye ve Avrupa Ekonomik Alanı dışında işlenebilir.

Bir form, verilerin hizmet sağlayıcılarla paylaşılıp paylaşılmadığını veya onlar tarafından işlenip işlenmediğini soruyorsa "evet" yanıtını ver. Sağlayıcıları yalnızca gizlilik politikasında adlandır ve yayımlamadan önce listeyi gerçek kurulumla karşılaştır: `keyra-server/legal` içindeki taslak Vercel, Neon, Upstash ve Resend'i sayar, ama sunucu başkalarıyla da çalışabilir.

İşletmeci, sağlayıcıların verileri yalnızca hizmet için işlediğini doğrularsa üç beyan da verilebilir: veriler satılmaz, tek amaçla ilgisiz bir iş için kullanılmaz, kredi değerlendirmesi veya borç verme için kullanılmaz.

### Veri kullanımı: AMO

Manifest'teki `data_collection_permissions.required`:

| Değer | Neden |
|---|---|
| `authenticationInfo` | Kullanıcı adları ve parolalar masaüstü uygulamasına veya şifreli olarak Keyra sunucusuna gider; hesaba girerken ana paroladan türetilen bir anahtar ve iki adımlı doğrulama kodu gönderilir. |
| `browsingActivity` | Uygulama modunda geçerli sayfanın adresi, girişlerini bulmak için masaüstü uygulamasına gider. Hesap modunda arama tarayıcının içinde yapılır. |
| `financialAndPaymentInfo` | Kartlar kullanıcının seçtiği sayfalara doldurulur. |
| `personallyIdentifyingInfo` | E-posta adresi Keyra sunucusuna ve onun e-posta sağlayıcısına gider; kimlik bilgileri kullanıcının seçtiği sayfalara doldurulur. |

0.1.0 sürümü sayfa adresi için `websiteActivity` bildiriyordu. Mozilla bu adı tıklama, kaydırma ve yazma için, `browsingActivity` adını ise adresler için kullanır; bu yüzden 0.2.0 ikincisini bildirir.

Giriş yapılan cihazın adında tarayıcı ve işletim sistemi bulunur, örneğin "Keyra extension · Firefox · Windows". Mozilla'nın `technicalAndInteraction` türü bu veriyi kapsar, ancak yalnızca isteğe bağlı olarak bildirilebilir ve eklentide bunun için bir ayar yoktur. Gizlilik politikasında ve inceleme notlarında belirt.

İnceleme notu İngilizce bölümdedir.
