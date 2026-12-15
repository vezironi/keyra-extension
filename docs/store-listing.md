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

> Keyra fills in your passwords, saves new logins and generates strong passwords as you browse. Sign in with your Keyra account to use your vault in the browser on its own, or connect the extension to the Keyra desktop app on your computer.
>
> Important: you need a Keyra account or the Keyra desktop app. Accounts are created in the app, so install Keyra first if you're new.
>
> TWO WAYS TO USE IT
>
> • With a Keyra account: Your vault syncs across your devices with end-to-end encryption. The desktop app doesn't have to be running, and your vault also opens offline.
> • With the Keyra app: The extension asks the app on your computer for your logins over a local address (127.0.0.1) and stores no copy of your vault.
>
> WHAT IT DOES
>
> • Autofill in the field: Click into a login field and Keyra shows the saved logins for that site. Pick one and it fills your username, password and 2FA code. It also works on two-step sign-in pages that ask for the username and the password on separate screens.
> • Offers to save logins: When you sign in or create an account, Keyra offers to save the login. If you change a password, it offers to update the saved one. You can turn this off for any site with "Never for this site".
> • Strong password generator: Create unique passwords from 8 to 64 characters or PINs from 4 to 12 digits, with a strength meter. On sign-up forms, Keyra fills the password and confirm fields together.
> • Cards and identities: Fill payment and address forms, including card fields that sit inside payment provider frames.
> • Quick access popup: See the logins for the current site, search your logins, cards and identities, and copy usernames, passwords or 2FA codes in one click.
> • Keyboard shortcuts: Ctrl+Shift+Y opens Keyra, Ctrl+Shift+L fills the login, Ctrl+Shift+9 generates and fills a password. You can also use the right-click menu, and the toolbar badge shows how many logins are saved for the site.
>
> PRIVACY AND SECURITY
>
> • Encrypted before it leaves: With an account, your vault is encrypted in your browser before it is sent. The server can't read its contents and never gets your master password.
> • What the server does see: Your email address, your devices' names, IP address, and the number, size and change times of your encrypted records. The hosted server uses outside providers for hosting, the database, abuse limits and email, and they may process this data abroad. The privacy policy has the details.
> • Locks by itself: With an account, the vault locks after 5, 10, 30 or 60 minutes without activity, or when the browser closes. With the app, it locks when the app locks.
> • You approve the app connection: Pairing asks you to confirm a matching code in the Keyra app, and you can remove the connection at any time.
> • Hidden from websites: Keyra's in-page menus run in a closed shadow DOM that web pages can't read. Lists never include passwords. A password is sent only for the single login you choose to fill.
> • No ads, no analytics, no sale of data.
>
> GETTING STARTED
>
> With a Keyra account:
> 1. Click the Keyra icon in your toolbar and choose "Sign in with your Keyra account".
> 2. Enter your email and master password, and the 6-digit code if you use two-step verification.
>
> With the Keyra app:
> 1. Open the Keyra app and unlock it.
> 2. In Keyra, go to Settings → Browser and allow the browser extension.
> 3. Click the Keyra icon in your toolbar, choose "Connect to the app on this computer", then "Connect to Keyra", and approve the code in the app.
>
> GOOD TO KNOW
>
> Editing items, attachments, two-step verification settings and account recovery are in the Keyra app. Nobody can reset a forgotten master password; the recovery kit from the app is the only way back.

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
| `unlimitedStorage` | Keeps the browser from deleting the encrypted copy of the vault, and changes not sent to the server yet, when disk space runs low. |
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

> Keyra sen gezinirken parolalarını doldurur, yeni girişleri kaydeder ve güçlü parolalar üretir. Keyra hesabınla giriş yapıp kasanı doğrudan tarayıcıda kullanabilir veya eklentiyi bilgisayarındaki Keyra masaüstü uygulamasına bağlayabilirsin.
>
> Önemli: Keyra hesabı veya Keyra masaüstü uygulaması gerekir. Hesap uygulamada açılır; Keyra'yı ilk kez kullanıyorsan önce uygulamayı kur.
>
> İKİ KULLANIM YOLU
>
> • Keyra hesabıyla: Kasan cihazların arasında uçtan uca şifreli olarak senkronize edilir. Masaüstü uygulamasının çalışması gerekmez, kasan çevrimdışıyken de açılır.
> • Keyra uygulamasıyla: Eklenti, girişlerini bilgisayarındaki uygulamadan yerel bir adres (127.0.0.1) üzerinden ister ve kasanın bir kopyasını saklamaz.
>
> NELER YAPAR
>
> • Alanda otomatik doldurma: Bir giriş alanına tıkla, Keyra o site için kayıtlı girişleri göstersin. Birini seçince kullanıcı adını, parolanı ve 2FA kodunu doldurur. Kullanıcı adını ve parolayı ayrı ekranlarda soran iki adımlı sayfalarda da çalışır.
> • Girişleri kaydetmeyi önerir: Giriş yaptığında veya hesap açtığında girişi kaydetmeyi, parolanı değiştirdiğinde kayıtlı olanı güncellemeyi önerir. Bunu istediğin sitede "Bu sitede asla" ile kapatabilirsin.
> • Güçlü parola üretici: 8-64 karakterlik benzersiz parolalar veya 4-12 haneli PIN'ler oluştur, gücünü göstergeden gör. Kayıt formlarında parola ve parola tekrarı alanlarını birlikte doldurur.
> • Kartlar ve kimlikler: Ödeme ve adres formlarını doldurur; ödeme sağlayıcısının çerçevesindeki kart alanlarında da çalışır.
> • Hızlı erişim penceresi: Bulunduğun sitenin girişlerini gör, girişlerinde, kartlarında ve kimliklerinde ara, kullanıcı adını, parolayı veya 2FA kodunu tek tıkla kopyala.
> • Klavye kısayolları: Ctrl+Shift+Y Keyra'yı açar, Ctrl+Shift+L girişi doldurur, Ctrl+Shift+9 parola üretip doldurur. Sağ tık menüsünü de kullanabilirsin; araç çubuğundaki rozet o site için kaç giriş kayıtlı olduğunu gösterir.
>
> GİZLİLİK VE GÜVENLİK
>
> • Gönderilmeden önce şifrelenir: Hesapla kullanırken kasan, gönderilmeden önce tarayıcında şifrelenir. Sunucu içeriğini okuyamaz, ana parolan sunucuya hiç gitmez.
> • Sunucunun gördükleri: E-posta adresin, cihazlarının adı, IP adresin ve şifreli kayıtlarının sayısı, boyutu ve değişme zamanı. Sunucu; barındırma, veritabanı, kötüye kullanım sınırları ve e-posta için dış hizmet sağlayıcılar kullanır, bunlar verileri yurt dışında işleyebilir. Ayrıntılar gizlilik politikasındadır.
> • Kendiliğinden kilitlenir: Hesapla kullanırken kasa 5, 10, 30 veya 60 dakika işlem yapılmayınca ya da tarayıcı kapanınca kilitlenir. Uygulamayla kullanırken uygulama kilitlenince kilitlenir.
> • Uygulama bağlantısını sen onaylarsın: Eşleşme sırasında aynı kodu Keyra uygulamasında onaylarsın, bağlantıyı istediğin zaman kaldırabilirsin.
> • Web sitelerinden gizlidir: Keyra'nın sayfa içi menüleri, web sayfalarının okuyamadığı kapalı bir shadow DOM içinde çalışır. Listelerde parola bulunmaz. Yalnızca doldurmayı seçtiğin girişin parolası gönderilir.
> • Reklam yok, analiz yok, veri satışı yok.
>
> BAŞLARKEN
>
> Keyra hesabıyla:
> 1. Araç çubuğundaki Keyra simgesine tıkla ve "Keyra hesabınla giriş yap" seçeneğini seç.
> 2. E-postanı ve ana parolanı, iki adımlı doğrulama kullanıyorsan 6 haneli kodu da gir.
>
> Keyra uygulamasıyla:
> 1. Keyra uygulamasını aç ve kilidini aç.
> 2. Keyra'da Ayarlar → Tarayıcı bölümünden tarayıcı eklentisine izin ver.
> 3. Araç çubuğundaki Keyra simgesine tıkla, "Bilgisayardaki uygulamaya bağlan" seçeneğini, ardından "Keyra'ya bağlan" düğmesini seç ve kodu uygulamada onayla.
>
> BİLMEN GEREKENLER
>
> Kayıt düzenleme, ek dosyalar, iki adımlı doğrulama ayarları ve hesap kurtarma Keyra uygulamasındadır. Unutulan ana parolayı kimse sıfırlayamaz; tek yol uygulamadan aldığın kurtarma kitidir.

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
| `unlimitedStorage` | Disk alanı azaldığında tarayıcının kasanın şifreli kopyasını ve henüz sunucuya gönderilmemiş değişiklikleri silmesini önler. |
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
