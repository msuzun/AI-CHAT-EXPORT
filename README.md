# Chat Export for ChatGPT

Bağımsız bir uzantıdır; OpenAI ile bağlantılı değildir, OpenAI tarafından geliştirilmez veya desteklenmez. “ChatGPT” adı desteklenen hizmeti belirtir; adın kullanılması için bir marka izni alındığı iddia edilmez.

ChatGPT sohbetlerini PDF, Markdown, Word, etkileşimli HTML ve düz metin olarak dışa aktaran Chrome uzantısı. Yalnızca `chatgpt.com` ve `chat.openai.com` üzerinde çalışır.

## Kurulum

1. Kararlı Node.js LTS ile `npm ci`, ardından `npm run build` çalıştırın. Güncel PDF bağımlılıkları yerel olarak derlenir.
2. Chrome’da `chrome://extensions` sayfasını açın ve geliştirici modunu etkinleştirin.
3. **Paketlenmemiş öğe yükle** ile `dist/chromium` klasörünü seçin. Firefox paketi `dist/firefox` altında oluşturulur.
4. Zaten yüklüyse uzantının **Yenile** düğmesine basın ve açık ChatGPT sekmesini yenileyin.

## Kullanım

Sohbeti açın, yanıtın tamamlanmasını bekleyin ve uzantıdan biçimi seçip dışa aktarın. Aynı sekmede sohbet değiştirdiğinizde sayfayı yenilemeniz gerekmez. Aktarım sırasında başka bir sohbete geçerseniz uzantı eski işlemi durdurur. Yeni sohbeti dışa aktarmak için aktarımı yeniden başlatın. Toplu aktarım, sayfada yüklenmiş sohbet bağlantılarına bağlıdır.

Sağ tık menüsü ve uzantı penceresi beş biçimde de aynı aktarım işlevini kullanır. Tek HTML seçeneği **Etkileşimli HTML (.html)** biçimidir. Eski HTML tercihlerinin ikisi de otomatik olarak bu seçeneğe taşınır. Önceden indirilen dosyaları yeni kontrollerle kullanmak için sohbeti yeniden aktarın.

Sağ tık menüsünün dili **Ayarlar → Arayüz dili → Kaydet** seçimiyle değişir. Türkçe ve İngilizce desteklenir; değişiklik için tarayıcıyı yeniden başlatmak gerekmez. 1.3.2 sürümü ayrıca kod renklendirmenin kaynak metne HTML parçaları eklemesine neden olan hatayı düzeltir.

### Etkileşimli HTML ve Canvas

1. Sohbeti açın. Bir Canvas uygulamasını da kaydetmek istiyorsanız mümkünse güncel kaynak kodunu Canvas'ta açın.
2. Uzantıdaki **Kaydetme biçimi** listesinden **Etkileşimli HTML (.html)** seçip **Aktar** düğmesine basın. Aynı biçim sağ tık menüsünden ve varsayılan biçim ayarından da seçilebilir.
3. Önizlemede mesajları ve kontrolleri inceleyin. **Dışa aktar** ile `sohbet.html` dosyasını kaydedin. Tarayıcıda çift tıklayarak açılabilen bu dosya için uzantı veya ChatGPT oturumu gerekmez.
4. Slaytları oklarla, sürükleyerek, dokunarak veya doğrudan sayfa seçerek değiştirin. Sekmeler, sayısal sürgüler, kod kopyalama ve görsel büyütme de dosya içinde çalışır.
5. Görevi kutusuna veya satırına tıklayarak işaretleyin. Görev kartının sayacı ve ilerleme çubuğu güncellenir. Karttaki sıfırlama düğmesi yalnızca o kartın seçimlerini temizler. Arama simgesi, kapalı bölümler dahil mesajlarda arama yapar. Ay simgesiyle temayı değiştirebilirsiniz.
6. İndirilen dosyada seçimleri ve sürgü değerlerini saklamak için üst çubuktaki **İlerlemeyi yeni bir HTML dosyasına kaydet** simgesini kullanın. Devam etmek için yeni dosyayı açın. Bu kopya sohbetin tamamını içerir. Arama metni ve çalışan Canvas uygulamasının durumu kaydedilmez.

**Görev ve puan kartlarında** etiketlere tıklayarak seçim yapabilirsiniz. Desteklenen kartlarda doğru ve yanlış sayıları, puan ve hedefe kalan miktar değişir. Geçme eşiği yalnızca karttaki sayılarla doğrulanabildiğinde kullanılır. Bazı düğmeler dosyadaki ilgili bölüme gider veya isteği panoya kopyalar. Dış bağlantılar internet gerektirir.

**Kartlar ve görseller** için uzantı, desteklenen bileşenlerin sütun sayısını, boşluklarını, yazı boyutunu, renklerini ve çubuk uzunluklarını alır. Galerilerde yana kaydırın veya okları kullanın. Büyütülen görseller arasında klavyenin yön tuşlarıyla da gezebilirsiniz.

**Açılır konu listelerinde** uzantı, bölüm sayılarının kart toplamıyla eşleştiği desteklenen panellerin başlıklarını sırayla açar ve önceki durumuna döndürür. Görevleri işaretlemez. İndirilen dosyada bir görevi değiştirdiğinizde hem bölüm sayacı hem de kartın toplamı ve ilerleme çubuğu güncellenir. Bölümü kapatıp açtığınızda işaretler korunur. Dosya yeniden açıldığında dışa aktarma anındaki duruma döner.

**Uygulamalar** için kaydedilmiş dosyada **Kod** ile kaynağı inceleyip yalnızca güvendiğiniz örneklerde **Çalıştır** düğmesini kullanın. Uygulama dosya açılırken veya uzantının önizlemesinde çalışmaz. Her çalıştırma ayrı bir tarayıcı çerçevesinde başlar. **Yeniden başlat** uygulamayı sıfırlar. Orijinal sohbet, hatırlatıcılar ve dış hizmetler değiştirilmez.

Uzantı görünen uygulama kodunu, okunabilen yerel HTML önizlemelerini ve etkin sohbet dalından çözülebilen Canvas düzenlemelerini kullanır. HTML, JavaScript ve React (JSX/TSX) desteklenir. Gerektiğinde React, React DOM ve Tailwind stilleri için yerel kod dosyaya eklenir. Başka npm paketleri, uzaktaki dosyalar, oturum ve sunucu gerektiren işlemler çevrimdışı çalışmayabilir. Erişilemeyen bir çerçevenin veya kısmen yüklü bir editörün tam kaynak kodu çıkarılamaz. Kaydedilmiş HTML, aynı konuşmaya yeni bir yapay zekâ yanıtı ekleyemez.

## Aktarım davranışı

- ChatGPT'nin yeni sohbet düzeninde aynı bölümde görünen soru ve yanıt ayrı mesajlar olarak okunur. Gizli alternatif yanıtlar aktarılmaz.
- Uzantı ekrandaki mesajları okurken açık sohbetin bilgilerini de ister. Kimlikler ve sıra etkin sohbet dalıyla birebir eşleşirse sayfayı kaydırmadan devam eder. Diğer durumlarda kaydırma alanını iki yönde kontrol eder. Ekrandan kaldırılan mesajlar kimlikleriyle saklanır. Yalnızca yeni ve değişen mesajlar yeniden işlenir.
- Sayfa yeni açılıyorsa önce etkileşimli yanıtların görünmesi beklenir. Sayfadan mesaj okunamazsa doğrulanabilen etkin dal yedek olarak kullanılabilir. Paylaşılan sohbetlerde yalnızca sayfa içeriği kullanılır.
- Sırada boşluk varsa veya mesaj okuma 45 saniye ilerlemezse uzantı hata gösterir. Mesajlar doğrulandıktan sonra ek bilgiler için en fazla 5 saniye daha beklenir. Süre dolarsa o ana kadar alınmış metin, zaman bilgisi ve görseller kullanılır.
- Uzun kullanıcı mesajlarındaki göster/gizle kontrolleri içerikten çıkarılır; satır sonları korunur.
- Mesajın yanındaki yüklenmiş/üretilmiş görseller, canvas ve görsel önizlemeler aktarım kapsamına alınır. Görseller mümkün olduğunda dosyaya gömülür.
- ChatGPT’nin oturum içi sohbet verisi erişilebilirse tam kullanıcı metni, ekler ve ekranda bulunmayan mesajlar aktif sohbet dalından tamamlanır. Eşleştirme mesaj kimliği üzerinden yapılır; alternatif yanıt dalları birleştirilmez.
- PDF sayfa boyutundaki parçalar halinde çizilir; tek bir uzun mesaj için devasa canvas oluşturulmaz. Metin satırlarının ortasından bölünmesi mümkün olduğunca önlenir.
- Erişilemeyen medya için ek bilgisi gösterilir. Dosya eki kartı, dosyanın bütün sayfalarının veya içeriğinin aktarılması anlamına gelmez.

### Etkileşimli yanıtlar

- PDF’de kaydırmalı yanıtların her slaytı, görselleriyle birlikte sıralı ve numaralı bir bölüm olarak görünür. PDF sayfasına sığan bölümler mümkün olduğunca bölünmeden yerleştirilir.
- PDF’de sekmeler ve açılır bölümler başlıklarıyla birlikte açılmış halde aktarılır. İçerik yalnızca gezinirken yükleniyorsa uzantı tanıdığı gezinme kontrollerini kullanır ve başlangıçtaki seçime geri döner.
- Görevler ve seçimler aktarım anındaki durumlarıyla gösterilir. `[x]` işaretli, `[ ]` işaretsiz, `[-]` kısmen işaretli anlamına gelir. İlerleme değerleri ve görev düğmelerinin metinleri korunur. Aktarım görevleri çalıştırmaz veya işaretlemez.
- PDF ve diğer statik biçimler tüm bölümleri açık gösterir. Etkileşimli HTML, etkin slayt ve sekme ile seçimlerin başlangıç durumunu korur. Aynı mesajın alternatif yanıtları arasında geçiş yapılmaz.

## Sınırlar

Kart görünümü, dışa aktarma anında okunabilen renk ve boyutlardan oluşturulur. Tarayıcı genişliği, yazı tipleri ve tema değiştikçe yerleşim farklılaşabilir. Sohbetin dışındaki kenar çubuğu ve yazma alanı kopyalanmaz. Sunucuya bağlı haritalar veya özel etkileşimler çevrimdışı çalışmayabilir.

Bir bileşenin sayfa sayısı belirlenebildiği halde tüm sayfaları okunamıyorsa aktarım hata verir. Erişilemeyen gömülü uygulamalar, tanınmayan özel kontroller ve yalnızca bir işlem gerçekleştirildikten sonra üretilen içerikler tam olarak aktarılamayabilir.

ChatGPT’nin sayfa yapısı ve oturum içi uç noktaları değişebilir. Bunlar resmi, kararlı bir sohbet dışa aktarma API’si değildir. Sohbet verisine erişilemediğinde kaydırarak toplanan sayfa içeriği kullanılır. Sayfanın yüklenme ve mesaj kimliği işaretleri değişirse yükleyicinin güncellenmesi gerekebilir. Paylaşılan sohbetlerde de sayfa içeriği kullanılır.

PDF mevcut html2pdf tabanlı motorla görüntü olarak üretilir; metin seçilebilir değildir. Düzenlenebilir metin için Word, Markdown veya HTML tercih edilebilir. Çok büyük sohbetlerde PDF üretimi zaman alabilir.

1.3.1 sürümünde bulut bağlantıları ve ilgili izinler kaldırılmıştır. Ayarlar doğrulanır; Türkçe/İngilizce arayüz ve açık/koyu/sistem teması desteklenir. Sohbet önizlemeleri geçici yerel depolamada tutulur; saklama ve temizleme ayrıntıları [gizlilik metninde](PRIVACY.md) açıklanmıştır.

Yayın paketleri ve kısa mağaza adımları: [PUBLISHING.md](PUBLISHING.md). Paket hazırlamak mağaza onayı veya bütün tarayıcılarda gerçek hesap testinin tamamlandığı anlamına gelmez.

Geliştirici kontrolleri: `npm run check`, `npm test`, `npm audit`, `npm run build`. Firefox 140+ masaüstü için ayrı manifest üretilir; bu ortamda Firefox gerçek tarayıcı testi yapılamamıştır.

## Doğrulama

`npm run benchmark` komutu Chrome’da 100 ve 200 mesajlık yerel sohbetleri iki şekilde sınar. İlkinde bütün mesajlar hazırdır. İkincisinde mesajlar kaydırma sırasında eklenir ve ekrandan kaldırılır. Her denemede okuma, önizleme ve HTML dosyası oluşturmanın toplam süresi 30 saniyeyi aşarsa kontrol başarısız olur. Sonra dosya açılır, sıra, içerik ve denetimler doğrulanır. Ağ üzerinden ek indirme, PDF çizimi ve kayıt penceresinde geçen süre ölçüme dahil değildir.

Etkileşimli HTML testleri yerel örneklerden oluşturulan dosyayı Chrome'da yeniden açar. İlk seçimlerin korunması, mesaj filtresi, kod ve başlık kaçışları, gömülü resimler, HTML ve React sayaçları, Tailwind stilleri ve uygulamanın sohbet belgesinden yalıtılması kontrol edilir.

`npm test` içindeki tarayıcı testleri yerel Chrome veya Chromium ile yeni sohbet düzeninden PDF üretimini, eski düzende eklerin korunmasını, slaytları, sekmeleri, açılır bölümleri ve görev durumlarını kontrol eder. Tarayıcı standart konumda değilse `CHROME_BIN` değişkenine çalıştırılabilir dosyanın yolunu verin. Tarayıcı bulunamazsa bu testler atlanır.

Geçmiş yükleyicisi; son mesajdan başlama, gecikmeli eklenen eski mesajlar, 11 saniyelik yükleme gecikmesi, ekrandan kaldırılan mesajlar, aynı metinli ayrı promptlar ve takılı yükleme senaryolarıyla yerel Chrome’da kontrol edildi. İlk prompt ve dosya ekiyle birlikte bütün mesajların doğru sırada PDF üretimine ulaşması, takılmada ise kısmi çıktı verilmemesi doğrulandı.

Yerel Chrome örneklerinde 150.110 karakterlik / 3.600 satırlık prompt ve iki görsel 75 sayfalık PDF’e aktarıldı; boş sayfa bulunmadı ve görsellerin çizimi doğrulandı. Çoklu görsel/canvas, arayüz düğmesi temizliği, tam prompt kurtarma ve aktif sohbet dalı eşleştirmesi de kontrol edildi. Bu kontroller oturum açılmış gerçek ChatGPT hesabındaki uçtan uca doğrulamanın yerine geçmez.

Eski çoklu platform adaptörleri, kullanılmayan yardımcı modüller, geliştirme belgeleri ve test örnekleri dağıtım ağacından kaldırılmıştır.
