# SandalyeciMetin masaüstü uygulaması (Windows)

Canlı siteyi (`appUrl`) kendi penceresinde açan Electron kabuğu. Web'e çıkan her
güncelleme masaüstüne de anında gelir; kabuk yalnızca web'in yapamadıklarını ekler:

- **Oyundayken de bas-konuş:** Ayarlar > Ses'teki konuşma tuşu ve mikrofon aç/kapat
  kısayolu, uygulama arka plandayken de çalışır (sistem geneli tuş dinleme, `uiohook-napi`).
  Uygulama odaktayken tuşları sayfanın kendisi yakalar; kabuk yalnızca odak dışındaki
  basışları iletir, bas-konuşun kendisi web'deki ile aynı koddan çalışır.
- **Ekran paylaşımı seçici:** ekran veya pencere seç, istersen bilgisayar sesiyle.
- Sistem tepsisi (kapatınca tepside kalır), Windows açılışında başlatma, tek pencere,
  sağ tık menüsü, Türkçe yazım denetimi, bağlantı yoksa "tekrar dene" ekranı.
- GitHub Releases üzerinden otomatik güncelleme.

## Ad değişince

Yalnızca `package.json`'daki `productName`, `appUrl` ve `build.appId`, bir de
`src/main.js`'teki `setAppUserModelId` değişir. Simge: `build/icon.png` (en az 256x256).

## Geliştirme

```
cd desktop
npm install
npm start                      # canlı siteyi açar
DESKTOP_APP_URL=http://localhost:5173 npm start   # yerel Vite sunucusunu açar
npm run dist                   # dist/ altına Windows kurulum dosyası
```

## Yayınlama

`.github/workflows/desktop.yml`, `desktop/` değişince Windows'ta derler:
- Her dalda: kurulum dosyası Actions sayfasında "windows-kurulum" olarak indirilir.
- `main`'de: `package.json`'daki sürüm için GitHub Release açılır, kurulu uygulamalar
  bunu kendiliğinden indirir. Yeni sürüm için `version`'ı artırmak yeterli.

Sitedeki "masaüstü uygulamasını indir" bağlantısı `releases/latest` sayfasına gider.
Kod imzası olmadığı için Windows ilk kurulumda "Windows kişisel bilgisayarınızı korudu"
uyarısı gösterebilir: "Ek bilgi" > "Yine de çalıştır".
