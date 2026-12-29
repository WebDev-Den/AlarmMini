"""Build the UA/EN A4 manual, two-sided A6 insert and internal A4 protocol.

Requires ReportLab and Arial TTF (see customer-materials.md). Only customer
PDFs are copied to the installer's public downloads. No device input is used.
"""
import argparse
from pathlib import Path
import shutil

from reportlab.graphics import renderPDF
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4, A6, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph

ROOT = Path(__file__).resolve().parents[1]
SITE = 'https://alarmmini.vercel.app/'
SUPPORT = 'https://t.me/+j3zFZHE5gGoyNGYy'
NAVY = HexColor('#0A1530')
BLUE = HexColor('#145297')
GRAY = HexColor('#41536B')
PALE = HexColor('#ECF5FF')
LINE = HexColor('#B6C9DE')
WARM = HexColor('#FFF3CF')

COPY = {
    'UA': {
        'guide': 'Посібник  /  LED-мапа тривог України', 'start': 'Перший запуск',
        'sections': [
            ('Підключіть мапу до Wi-Fi', 'Увімкніть мапу. На телефоні виберіть відкриту мережу <b>AlarmMap-Setup-XXXXXX</b> своєї мапи. Залишайтеся в ній, навіть якщо немає інтернету. Відкрийте <b>http://192.168.4.1</b>, виберіть домашню мережу <b>2,4 ГГц</b> і збережіть пароль. Поверніться до домашнього Wi-Fi.'),
            ('Відкрийте панель своєї мапи', 'На етикетці мапи знайдіть адресу панелі й пароль адміністратора. Введіть адресу в браузері й увійдіть. Обидва реквізити також доступні через USB у розділі <b>Додаткові налаштування</b> інсталятора без запису прошивки.'),
            ('Виберіть мову та місцевий час', 'Мову перемикає <b>UA / EN</b>. У розділі <b>Нічний режим → Часовий пояс</b> виберіть місто або <b>Визначити з браузера</b>. Для подарунка вкажіть місто одержувача. Перехід на літній час автоматичний. Натисніть <b>Зберегти</b>.'),
            ('Налаштуйте кольори й розклад', '<b>Кольори</b> задають вигляд станів і яскравість удень та вночі. У <b>Нічному режимі</b> вкажіть початок і кінець. Профіль уже налаштовано. Перед змінами зробіть <b>Експорт</b> у JSON, для відновлення — <b>Імпорт</b>. Копія може містити паролі. Не надсилайте її іншим.'),
        ],
        'update': 'Оновлення через USB',
        'steps': [
            '<b>Карта.</b> На комп’ютері відкрийте сайт у Chrome або Edge. Виберіть <b>Оновити карту</b>. Перше встановлення стирає наявні налаштування.',
            '<b>USB.</b> Під’єднайте мапу кабелем для даних і виберіть її порт у браузері. Якщо інсталятор не визначить плату автоматично, виберіть модель вручну.',
            '<b>Запис.</b> Звірте модель із маркуванням. Лише за збігу підтвердьте модель і натисніть <b>Оновити й зберегти налаштування</b>. До завершення не закривайте вкладку й не від’єднуйте USB. Потім оновіть сторінку мапи.',
        ],
        'help': '<b>Панель не відкривається?</b> Перевірте, чи обидва пристрої в одній мережі, або спробуйте IP з інсталятора. <b>Дані застаріли?</b> Перевірте Wi-Fi, інтернет і розділ MQTT. Порядок джерел: MQTT → Tryvoha.online → власна адреса, якщо її задано.',
        'note': '<b>Втрата даних не означає відбою.</b> Мапа лише доповнює офіційні сповіщення. Керуйтеся ними, навіть якщо світлодіоди не світяться.',
        'qr': 'Сайт, демо й оновлення', 'support': 'Підтримка в Telegram',
        'demo': 'Онлайн-демо на сайті не показує стан вашого пристрою.',
        'footer': 'Прошивка v2.1.9  •  Особисте використання дозволено. Комерційне — за попередньою письмовою згодою автора.',
        'quick': [
            ('Увімкніть мапу', 'На телефоні виберіть <b>AlarmMap-Setup-XXXXXX</b> своєї мапи. Пароль не потрібен. Залишайтеся в мережі без інтернету.'),
            ('Додайте домашній Wi-Fi', 'Відкрийте <b>http://192.168.4.1</b> у браузері. Виберіть домашню мережу <b>2,4 ГГц</b> і збережіть її пароль.'),
            ('Відкрийте свою мапу', 'Знову підключіться до домашнього Wi-Fi. Введіть у браузері адресу з етикетки мапи й увійдіть із вказаним там паролем адміністратора.'),
        ],
        'caption': 'QR відкриває сайт, а не панель мапи. Демо не показує стан вашого пристрою.',
    },
    'EN': {
        'guide': 'User guide  /  Ukraine LED alert map', 'start': 'Quick start',
        'sections': [
            ('Connect the map to Wi-Fi', 'Power on the map. On your phone, join your map’s open network, <b>AlarmMap-Setup-XXXXXX</b>. Stay connected even if your phone reports no internet. Open <b>http://192.168.4.1</b>, select your home <b>2.4 GHz</b> network and save its password. Rejoin your home Wi-Fi.'),
            ('Open your map’s dashboard', 'Enter the address printed on your map’s label in a browser. Sign in with the admin password on that label. You can also find the address and password in the installer’s <b>Advanced settings</b> over USB without installing firmware.'),
            ('Choose the language and local time', 'Switch languages with <b>UA / EN</b>. Under <b>Night mode → Time zone</b>, choose a city or select <b>Use browser time zone</b>. For a gift, choose the recipient’s city. Daylight saving time adjusts automatically. Select <b>Save</b>.'),
            ('Set colors and schedules', 'Use <b>Colors</b> for state colors and day/night brightness. Set start and end times in <b>Night mode</b>. The initial profile is already set up. Before making changes, <b>Export</b> a JSON backup. Use <b>Import</b> to restore it. Backups can contain passwords. Keep them private.'),
        ],
        'update': 'USB update',
        'steps': [
            '<b>Map.</b> Open the website in Chrome or Edge on a computer. Choose <b>Update my map</b>. First installation erases existing settings.',
            '<b>USB.</b> Connect the map with a USB data cable. Select its port in the browser. The installer detects supported boards when possible. Otherwise, select the model manually.',
            '<b>Install.</b> Check the model against the board label. Stop if it differs. Confirm the model and select <b>Update and keep settings</b>. Keep the tab open and USB connected until the update finishes. Then refresh your map’s dashboard.',
        ],
        'help': '<b>Can’t open the dashboard?</b> Check that both devices are on the same Wi-Fi or try the IP address shown in the installer. <b>Stale data?</b> Check Wi-Fi, internet access and the MQTT panel. Source order: MQTT → Tryvoha.online → custom URL, if configured.',
        'note': '<b>Missing data is not an all-clear.</b> This map is a supplementary display. Follow official emergency notifications even if the LEDs are off.',
        'qr': 'Website, demo and updates', 'support': 'Telegram support',
        'demo': 'The live demo on the website does not show your device’s status.',
        'footer': 'Firmware v2.1.9  •  Personal use permitted. Commercial use requires prior written permission from the author.',
        'quick': [
            ('Power on the map', 'On your phone, join your map’s network, <b>AlarmMap-Setup-XXXXXX</b>. No password is needed. Stay connected even without internet.'),
            ('Add your home Wi-Fi', 'Open <b>http://192.168.4.1</b> in your browser. Select your home <b>2.4 GHz</b> network and save its password.'),
            ('Open your map', 'Rejoin your home Wi-Fi. Enter the address from the map’s label in your browser. Sign in with the admin password on that same label.'),
        ],
        'caption': 'The QR opens the website, not your dashboard. The demo does not show your device’s status.',
    },
}


def document(path, title, size):
    path.parent.mkdir(exist_ok=True)
    c = canvas.Canvas(str(path), pagesize=size, pageCompression=1, invariant=1)
    c.setTitle('AlarmMini | ' + title)
    c.setAuthor('WebDev-Den')
    c.setCreator('AlarmMini')
    return c


def paragraph(c, text, x, y, width, size=9, leading=11, color=NAVY):
    style = ParagraphStyle('text', fontName='Arial', fontSize=size, leading=leading, textColor=color)
    p = Paragraph(text, style)
    _, h = p.wrap(width, 2000)
    p.drawOn(c, x, y - h)
    return y - h


def label(c, text, x, y, size=11, color=NAVY, bold=True):
    c.setFillColor(color)
    c.setFont('Arial-Bold' if bold else 'Arial', size)
    c.drawString(x, y, text)


def rule(c, x, y, width):
    c.setLineWidth(.6)
    c.setStrokeColor(LINE)
    c.line(x, y, x + width, y)


def masthead(c, x, top, width, title, lang):
    # Vector rendition of vercel/app/icon.svg, with the same folded-map colors.
    c.saveState()
    c.translate(x, top)
    c.scale(.71, -.71)
    for color, points in [('#8BD6FF', [1, 10, 13, 4, 13, 30, 1, 36]),
                          ('#438DFF', [15, 4, 25, 10, 25, 36, 15, 30]),
                          ('#FFDA73', [27, 10, 39, 4, 39, 30, 27, 36])]:
        c.setFillColor(HexColor(color))
        path = c.beginPath()
        path.moveTo(*points[:2])
        for i in range(2, 8, 2):
            path.lineTo(*points[i:i+2])
        path.close()
        c.drawPath(path, stroke=0, fill=1)
    c.setStrokeColor(NAVY)
    c.setLineWidth(2.6)
    c.setLineJoin(1)
    path = c.beginPath()
    path.moveTo(1, 22)
    for point in [(7, 22), (11, 14), (17, 28), (22, 18), (25, 22), (39, 22)]:
        path.lineTo(*point)
    c.drawPath(path)
    c.restoreState()
    label(c, 'AlarmMini', x+34, top-21, 21)
    label(c, title, x, top-46, 14, BLUE)
    c.setFillColor(PALE)
    c.roundRect(x+width-34, top-23, 34, 19, 5, stroke=0, fill=1)
    label(c, lang, x+width-24, top-17, 9, BLUE)
    rule(c, x, top-55, width)


def website_code(c, x, y, size):
    widget = qr.QrCodeWidget(SITE, barLevel='Q', barBorder=4)
    x0, y0, x1, y1 = widget.getBounds()
    drawing = Drawing(size, size, transform=[size/(x1-x0), 0, 0, size/(y1-y0), 0, 0])
    drawing.add(widget)
    renderPDF.draw(drawing, c, x, y)
    c.linkURL(SITE, (x, y, x+size, y+size), relative=1)


def web_link(c, x, y, width):
    paragraph(c, f'<link href="{SITE}">alarmmini.vercel.app</link>', x, y, width, 10, 12, BLUE)


def section(c, index, title, body, x, y, width, body_size, leading):
    label(c, f'{index:02d}', x, y-10, 10, BLUE)
    label(c, title, x+22, y-10, 11)
    return paragraph(c, body, x+22, y-14, width-22, body_size, leading)


def warning(c, text, x, y, width, height, size):
    c.setFillColor(WARM)
    c.roundRect(x, y, width, height, 5, stroke=0, fill=1)
    end = paragraph(c, text, x+8, y+height-5, width-16, size, size+2)
    if end < y+2:
        raise ValueError(f'Warning overflow: {end-y:.1f}')


def manual(output):
    c = document(output, 'User guide UA + EN | A4 / 2 x A5', landscape(A4))
    width, height = landscape(A4)
    half = width/2
    c.setStrokeColor(LINE)
    c.setDash(3, 4)
    c.line(half, 12, half, height-12)
    c.setDash()
    for index, (lang, data) in enumerate(COPY.items()):
        x, w = half*index+23, half-46
        top = height-18
        masthead(c, x, top, w, data['guide'], lang)
        y = top-62
        for n, (title, body) in enumerate(data['sections'], 1):
            y = section(c, n, title, body, x, y, w, 9.1, 11.2)-7
        rule(c, x, y, w)
        label(c, data['update'], x, y-16, 12, BLUE)
        y -= 23
        for n, text in enumerate(data['steps'], 1):
            label(c, str(n), x+3, y-9, 9.5, BLUE)
            y = paragraph(c, text, x+22, y, w-22, 9.1, 11.2)-4
        y = paragraph(c, data['help'], x, y-2, w, 8.7, 10.7, GRAY)
        if y < 124:
            raise ValueError(f'{lang}: manual overlaps footer at {y:.1f}')
        warning(c, data['note'], x, 86, w, 32, 8.7)
        website_code(c, x-4, 23, 62)
        label(c, data['qr'], x+63, 71, 9.5)
        web_link(c, x+63, 66, w-63)
        paragraph(c, f'<link href="{SUPPORT}">{data["support"]}</link>', x+63, 52, w-63, 9, 11, BLUE)
        paragraph(c, data['demo'], x+63, 38, w-63, 8.6, 10, GRAY)
        if paragraph(c, data['footer'], x, 21, w, 7, 8.5, GRAY) < 10:
            raise ValueError('License line overflow')
    c.showPage()
    c.save()


def card(output):
    c = document(output, 'Quick start UA + EN | A6 duplex', A6)
    width, height = A6
    x, w, top = 19, width-38, height-17
    for lang, data in COPY.items():
        masthead(c, x, top, w, data['start'], lang)
        y = top-66
        for n, (title, body) in enumerate(data['quick'], 1):
            y = section(c, n, title, body, x, y, w, 10.1, 12.5)-10
        if y < 152:
            raise ValueError(f'{lang}: card overlaps QR at {y:.1f}')
        rule(c, x, 152, w)
        website_code(c, x-4, 63, 88)
        label(c, data['qr'], x+88, 132, 10.5)
        web_link(c, x+88, 126, w-88)
        if paragraph(c, data['caption'], x+88, 108, w-88, 9, 11.2, GRAY) < 66:
            raise ValueError(f'{lang}: caption overflow')
        warning(c, data['note'], x, 17, w, 45, 9.2)
        c.showPage()
    c.save()


CHECKS = [
    ('Підготовка стенда', 'Звірте модель, версію прошивки й LittleFS, корпус, роз’єм, кабель і живлення. Використовуйте окрему мережу 2,4 ГГц, тестовий брокер та ізольовану тему. Не змінюйте спільні сервіси. За пошкодження, запаху чи перегріву припиніть тест і від’єднайте живлення.'),
    ('Перший запуск і базовий стан', 'Підключіть через AlarmMap-Setup-XXXXXX і 192.168.4.1. Перевірте вхід із власної етикетки, час та панель обома мовами. Зіставте LED із відомою картою стенда. Потрібні <b>mqtt</b>, <b>alertsFresh=true</b> та зростання mqttMessagesReceived. Демо сайту для цього не підходить.'),
    ('Світлодіоди й калібрування', 'Перевірте кожну позицію, прив’язку до регіону, кольори всіх станів профілю, денну й нічну яскравість, зміну розкладу та відсутність стороннього мерехтіння. Закрийте вкладку під час калібрування: після 2 хв без дій має повернутися мапа. Не надсилайте тестові тривоги в публічні канали.'),
    ('Втрата Wi-Fi', 'Вимкніть лише тестову точку доступу. Дочекайтеся wifiConnected=false і втрати актуальності. Увімкніть точку: без ручного перезапуску мають повернутися Wi-Fi, панель та свіжа карта MQTT. Повторне введення пароля не потрібне.'),
    ('Втрата інтернету', 'Залиште Wi-Fi, відріжте вихід назовні, зокрема до брокера й резервів. Перевірте локальну панель, wifiConnected=true, internetConnected=false. Після втрати актуальності останній стан не є відбоєм. Після автономного інтервалу перевірте пульсацію збереженого стану. Поверніть інтернет.'),
    ('Недоступний брокер', 'За робочого інтернету й синхронного часу заблокуйте MQTT лише для цього пристрою. Очікуйте <b>tryvoha</b>, актуальні дані й HTTP 200 за новим запитом. Для Криму лишається останнє значення. Відновіть брокер: сам факт з’єднання не повертає пріоритет MQTT, потрібна нова дійсна публікація.'),
    ('Брокер доступний, публікацій немає', 'Зупиніть тестового видавця на понад 90 с, не вимикаючи брокер. Перевірте перехід на резерв. Повтор збереженої брокером карти після підписки не підтверджує актуальності. Відновіть живі публікації частіше ніж раз на 90 с: навіть незмінна карта має повернути пріоритет MQTT.'),
    ('Актуальність і резерви', 'Без MQTT та Tryvoha перевірте власний URL, якщо налаштовано: <b>http</b> і свіжа карта. Вимкніть усі джерела на понад 90 с: <b>alertsFresh=false</b>, без хибного відбою. Відновлюйте у зворотному порядку. Запізніла HTTP-відповідь не має замінити свіжу MQTT-карту. Перевірку часу джерела див. на с. 2.'),
    ('Відновлення без стирання', 'Поза записом вимкніть і ввімкніть живлення без мережі. Знімок <b>saved</b> або <b>none</b> не означає актуальних даних. Поверніть мережу, звірте налаштування та нові публікації. За потреби оновлення дійте за процедурою на с. 2. Навмисний перезапуск проведіть до тривалого прогону.'),
]


def protocol(output):
    c = document(output, 'Передпродажний протокол | UA | A4', A4)
    width, height = A4
    x, w = 32, width-64

    def header(page, title):
        masthead(c, x, height-24, w, title, 'UA')
        label(c, 'Код виробу ____________________', x+193, height-44, 10, GRAY)
        rule(c, x, 38, w)
        label(c, 'AlarmMini   /   Внутрішній бланк   /   Прошивка v2.1.9   /   Не є сертифікатом безпеки', x, 24, 8.5, GRAY)
        label(c, f'{page} / 2', x+w-21, 24, 9, BLUE)
        return height-91

    def field(text, y):
        if pdfmetrics.stringWidth(text, 'Arial', 10) > w:
            raise ValueError('Record field wider than page')
        label(c, text, x, y-10, 10, NAVY, False)
        return y-21

    def block(y, title, text):
        label(c, title, x, y-11, 11.5, BLUE)
        return paragraph(c, text, x, y-17, w, 10, 13)-10

    y = header(1, 'Передпродажна перевірка  /  Один бланк на кожну мапу')
    y = field('Дата ____________   Плата ______________________   Прошивка / LittleFS ____________   LED ______', y)
    y = field('Код стенда ____________   Оператор ________________   Межа відновлення до тесту ________ с', y)
    y = paragraph(c, '<b>Позначки:</b> + пройдено, − збій, ? немає доказів. Час фіксуйте на с. 2. Після кожної відмови дочекайтеся нової карти MQTT у межах заданого часу. Не переходьте до наступної відмови без базового стану. Без живих даних немає підтвердження відбою.', x, y, w, 10, 12.5, GRAY)-10
    for n, (title, text) in enumerate(CHECKS, 1):
        rule(c, x, y, w)
        label(c, f'{n:02d}', x, y-16, 10, BLUE)
        label(c, title, x+25, y-16, 11)
        c.setStrokeColor(GRAY)
        c.rect(x+w-16, y-19, 14, 14, fill=0, stroke=1)
        y = paragraph(c, text, x+25, y-21, w-26, 9.8, 12.2)-8
    if y < 41:
        raise ValueError(f'Protocol p.1 overflow at {y:.1f}')
    c.showPage()

    y = header(2, 'Журнал відмов, тривалий прогін і рішення про відвантаження')
    y = paragraph(c, '<b>Однаковий часовий пояс для всіх записів.</b> Вкажіть джерело та актуальність під час збою, час повернення зв’язку й час першої свіжої карти MQTT. Відлік відновлення — від зняття обмеження до цієї публікації.', x, y, w, 9.8, 12.2)-7
    cols = [0, 92, 158, 280, 358, 453, w]
    c.setFillColor(PALE)
    c.rect(x, y-20, w, 20, fill=1, stroke=0)
    for i, title in enumerate(['Сценарій', 'Збій о', 'Джерело / fresh', 'Повернено', 'Свіжа MQTT', 'Час, с']):
        label(c, title, x+cols[i]+5, y-13, 9, BLUE)
    for offset in cols:
        c.setStrokeColor(LINE)
        c.line(x+offset, y, x+offset, y-130)
    y -= 20
    for title in ['04   Wi-Fi', '05   Інтернет', '06   Брокер', '07   Видавець', '08   Резерви']:
        rule(c, x, y, w)
        label(c, title, x+5, y-15, 9.5)
        y -= 22
    rule(c, x, y, w)
    y = block(y-10, 'Контроль часу джерела  /  Окремий тест версії', 'Зафіксуйте результат стендового або програмного тесту для цієї збірки: <b>stale=true</b> чи вік <b>source_updated_at</b> понад 90 с мають відхилятися навіть зі свіжим updated_at. Самого HTTP 200 недостатньо. Не змінюйте публічний сервіс. Програмний тест не замінює перевірку плати.')
    y = field('Тип тесту / код доказу ________________________   Результат ______   Відхилення _______________', y)
    y = block(y, '10   Безперервна робота 24–72 год', 'Після сценаріїв запустіть окремий прогін без запланованих збоїв. Задайте тривалість наперед. Збирайте діагностику кожні 30 с. Перевірте денний і нічний режими, панель і LED на початку, після зміни режиму та в кінці. Умови допуску: весь інтервал без прогалин, зависань і перезапусків, без стійкого падіння вільної пам’яті, застарілих даних або розбіжностей LED. Перевірте не лише перший і останній записи.')
    y = field('План ____ год   Початок _________________   Кінець _________________   Факт ____ год   Пояс ______', y)
    y = field('bootCount до / після ______ / ______   Мін. heapFree ______ Б   Прогалини ____   LED день / ніч ___ / ___', y)
    y = field('Код журналу _____________   Результат ____   Збої / дії ______________________________________', y)
    y = block(y, '11   Оновлення та захист даних', 'Працюйте лише з дозволеною платою й захищеною копією саме цього виробу. Звірте модель до запису. Оновлюйте зі збереженням, не переривайте USB. За помилки збережіть копію, відновіть її на цій самій платі та звірте профіль. Не застосовуйте перше встановлення для відновлення. Після виправлення повторіть перевірки й прогін.')
    y = block(y, '12   Перед пакуванням', 'Вилучіть тестові мережі, облікові дані, тестові знімки та копії за затвердженою процедурою. Перевірте чистий запуск, профіль, унікальний пароль та відповідність приватної етикетки саме цьому виробу. У журналі — лише код і показники, без адрес, паролів, токенів чи сирих логів. Перевірте друкований QR: тільки <b>https://alarmmini.vercel.app/</b>. Додайте посібник і картку.')
    y = block(y, '13   Бренд і межі застосування', 'До продажу перевірте письмову згоду WebDev-Den, умови LICENSE, права на бренд і сторонні сервіси. Не обіцяйте безперебійності, гарантованого сповіщення чи офіційного статусу. Мапа лише доповнює офіційні сповіщення. Відсутність даних або світла не означає відбою.')
    y = field('11 ____    12 ____    13 ____     Рішення:   [   ] допустити     [   ] затримати     Підпис _________________', y)
    y = paragraph(c, '<b>Затримайте відвантаження</b> за будь-якого збою, пропуску, непідтвердженої перевірки або сумніву щодо даних. Зазначте причину та код повторного протоколу: ____________________________', x, y, w, 9.6, 11.8, BLUE)
    if y < 41:
        raise ValueError(f'Protocol p.2 overflow at {y:.1f}')
    c.showPage()
    c.save()


def build(font_dir):
    for name, file in [('Arial', 'arial.ttf'), ('Arial-Bold', 'arialbd.ttf')]:
        pdfmetrics.registerFont(TTFont(name, str(font_dir / file)))
    pdfmetrics.registerFontFamily('Arial', normal='Arial', bold='Arial-Bold')
    public = ROOT / 'vercel/public/downloads'
    public.mkdir(exist_ok=True)
    for builder, output in [(manual, ROOT / 'docs/AlarmMini_User_Manual_UA_EN.pdf'),
                            (card, ROOT / 'documentation/AlarmMini_Quick_Start_UA_EN.pdf')]:
        builder(output)
        shutil.copyfile(output, public/output.name)
        print(output)
    internal = ROOT / 'documentation/AlarmMini_Pre_Sale_Protocol_UA.pdf'
    protocol(internal)
    print(internal)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--font-dir', type=Path, default=Path('C:/Windows/Fonts'))
    build(parser.parse_args().font_dir)
