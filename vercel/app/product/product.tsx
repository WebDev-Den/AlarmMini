"use client";

import { LanguageSwitcher, useLanguage } from "../language-provider";
import { LiveMap } from "../live-map";
import styles from "./product.module.css";

const community = process.env.NEXT_PUBLIC_TELEGRAM_URL ||
  process.env.NEXT_PUBLIC_ALARMMINI_TELEGRAM_URL || "https://t.me/+j3zFZHE5gGoyNGYy";

export function Product() {
  const { locale } = useLanguage();
  const en = locale === "en";
  const questions = en ? [
    ["What comes in the box?", "Ask the seller to confirm the controller, case, stand, USB cable and power adapter for your particular kit before ordering."],
    ["Do I need a computer?", "For a preloaded map, connect your phone to the map’s Wi-Fi and follow the setup guide. Use a computer and a USB data cable for firmware installation or updates."],
    ["What if the internet goes down?", "The map needs a connection for updates. Check the data status in its local panel. An old reading does not mean the alert has ended."],
    ["Can I dim the map at night?", "Set your time zone, night hours and brightness in the map’s local panel. You can also change the colours for each alert type."],
  ] : [
    ["Що входить до комплекту?", "Перед замовленням уточни в продавця модель контролера, наявність корпусу, підставки, USB-кабелю й блока живлення саме у твоєму комплекті."],
    ["Чи потрібен комп’ютер?", "Якщо карта вже прошита, під’єднай телефон до її мережі Wi-Fi та дотримуйся підказок. Для встановлення або оновлення прошивки потрібні комп’ютер і USB-кабель для передавання даних."],
    ["Що буде, якщо зникне інтернет?", "Без зв’язку карта не отримує оновлень. Перевір актуальність даних у локальній панелі. Старе показання не означає відбій."],
    ["Чи можна приглушити світло на ніч?", "У панелі карти вибери часовий пояс, години нічного режиму та яскравість. Кольори для кожного типу загрози теж можна змінити."],
  ];
  return <main className={`simple-shell ${styles.showcase}`}>
    <header className="topbar">
      <span className="brand"><img src="/icon.svg" alt="" width={38} height={38} />AlarmMini</span>
      <LanguageSwitcher />
    </header>
    <section id="map" className={styles.hero}>
      <div>
        <h1>AlarmMini</h1>
        <p className={styles.lead}>{en ? "An LED map of Ukraine for your desk." : "Світлодіодна карта України для твого столу."}</p>
        <p>{en ? "Each region lights up in its own colour as alerts change. This demo uses public data, not readings from your device." : "Колір кожної області змінюється разом зі станом тривоги. Тут показано демонстрацію на відкритих даних, а не показання твоєї карти."}</p>
        <div className={styles.actions}>
          <a href="#order">{en ? "How to order" : "Як замовити"}</a>
          <a href="/">{en ? "Open installer" : "Відкрити інсталятор"}</a>
        </div>
        <small>{en ? "The map does not replace official alerts." : "Карта не замінює офіційні сповіщення."}</small>
      </div>
      <div className={styles.demo}><LiveMap /></div>
    </section>
    <section className={styles.info}>
      <div>
        <h2>{en ? "Inside the map" : "Як влаштована карта"}</h2>
        <dl>{(en ? [["Coverage", "25 regions"], ["Lighting", "27 LEDs"], ["Connection", "2.4 GHz Wi-Fi"], ["Controller", "ESP32-C3 or ESP8266"]] : [["Покриття", "25 регіонів"], ["Підсвічування", "27 світлодіодів"], ["Зв’язок", "Wi-Fi 2,4 ГГц"], ["Контролер", "ESP32-C3 або ESP8266"]]).map(([term, value]) =>
          <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>
        <a href="/downloads/AlarmMini_Quick_Start_UA_EN.pdf" target="_blank" rel="noreferrer">{en ? "Quick start (PDF)" : "Швидкий старт (PDF)"}</a>
      </div>
      <div><h2>{en ? "Common questions" : "Часті запитання"}</h2>
        {questions.map(([question, answer], i) => <details key={i}><summary>{question}</summary><p>{answer}</p></details>)}
      </div>
    </section>
    <section className={styles.order} id="order">
      <div><h2>{en ? "Availability and support" : "Наявність і підтримка"}</h2>
        <p>{en ? "Ask the community where to contact the seller. Confirm the price, delivery and warranty in private. Do not post personal information or access codes in the group. This site does not take payments." : "Запитай у спільноті, як зв’язатися з продавцем. Ціну, доставку й умови гарантії узгодь приватно. Не публікуй у групі особисті дані чи коди доступу. Сайт не приймає оплату."}</p>
      </div>
      <div className={styles.actions}><a href={community} target="_blank" rel="noreferrer">{en ? "Open Telegram group" : "Відкрити групу в Telegram"}</a></div>
    </section>
  </main>;
}
