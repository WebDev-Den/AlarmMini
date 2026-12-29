/* Source text stays in the model; only visible text and accessibility labels change. */
(function () {
  let locale = "ua";
  let translate = text => text;
  const textSources = new WeakMap();
  const attributeSources = new WeakMap();
  const ignored = "script, style, textarea, code, pre, [translate='no'], [data-i18n-ignore]";
  const t = value => translate(value, locale);

  function text(element, source) {
    if (!element) return;
    element.textContent = t(source);
    if (element.firstChild) textSources.set(element.firstChild, { source, rendered: element.textContent });
  }

  function attribute(element, name, source) {
    if (!element) return;
    const values = attributeSources.get(element) || {};
    values[name] = source;
    attributeSources.set(element, values);
    element.setAttribute(name, t(source));
  }

  function localize(root = document.body) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest(ignored)) continue;
      const previous = textSources.get(node);
      const source = previous && previous.rendered === node.textContent ? previous.source : node.textContent;
      const trimmed = source.trim();
      const normalized = trimmed.replace(/\s+/g, " ");
      let translated = t(trimmed);
      if (translated === trimmed) translated = t(normalized);
      node.textContent = translated === trimmed || translated === normalized ? source : source.replace(trimmed, translated);
      textSources.set(node, { source, rendered: node.textContent });
    }
    root.querySelectorAll("[title], [placeholder], [aria-label]").forEach(element => {
      if (element.closest(ignored)) return;
      const originals = attributeSources.get(element) || {};
      for (const name of ["title", "placeholder", "aria-label"]) {
        if (element.hasAttribute(name)) attribute(element, name, originals[name] ?? element.getAttribute(name));
      }
    });
  }

  function html(element, value) {
    element.innerHTML = value;
    localize(element);
  }

  function select(value) {
    locale = window.AlarmLocale.normalizeLocale(value);
    document.documentElement.lang = window.AlarmLocale.htmlLanguage(locale);
    try { localStorage.setItem(window.AlarmLocale.STORAGE_KEY, locale); } catch { /* Optional persistence. */ }
    localize();
    document.querySelectorAll("[data-locale]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.locale === locale)));
    document.dispatchEvent(new Event("languagechange"));
  }

  // Both captive portals embed this file, but cannot load LittleFS CSS or main.js.
  // Enhance the existing form; startup.h still owns scanning, submission and polling.
  function setupPortal() {
    const form = document.getElementById("f");
    if (!form) return;
    const status = document.getElementById("s");
    const ssid = form.querySelector("#ssid");
    const main = form.closest("main");
    const heading = main.querySelector("h1");
    const intro = main.querySelector(".lead,.hint");
    const networks = document.getElementById("nets");
    main.insertAdjacentHTML("afterbegin", `<style>
      body{min-height:100vh;box-sizing:border-box;padding:clamp(10px,3vw,32px);background:radial-gradient(ellipse at 20% 0,#193964,transparent 70%),#091328;font:16px/1.45 'Segoe UI',system-ui,sans-serif}
      main{box-sizing:border-box;width:100%;max-width:550px;padding:clamp(14px,4vw,26px);background:#101e36;border:1px solid #2b405e;overflow-wrap:anywhere}
      main .language-switcher{align-items:center;margin:0 0 16px}main .language-switcher:before{content:'AlarmMini';margin-right:auto;color:#92d5ff;font-size:20px;font-weight:700}
      main h1{font-size:clamp(22px,5vw,30px);line-height:1.18}
      main ol{display:flex;gap:6px;list-style:none;padding:0;counter-reset:step;margin:16px 0}
      main li{flex:1;border-top:3px solid #405977;padding-top:6px;font-size:13px;color:#bbcee7}
      main li:last-child{flex:1.35}
      main li:before{counter-increment:step;content:counter(step) '. '}
      main li[aria-current]{color:#92d5ff;border-color:currentColor;font-weight:700}
      main :is(.hint,.lead,label,.pill,.status){font:inherit;font-size:14px;color:#c2d4ec;margin:8px 0}
      main .pill{display:flex;gap:6px;padding:0;border:0;color:#92d5ff}
      main .grid{grid-template-columns:minmax(0,1fr);gap:10px}main .row{grid-template-columns:1fr 1fr;gap:8px}
      main .nets{max-height:200px;padding:4px;scroll-padding:5px}main .net{margin:0;flex-wrap:wrap;font-weight:400}main .net b{white-space:pre-wrap}
      main .ghost{font-weight:600;font-size:14px;padding:4px;height:auto;text-wrap:balance}main input{margin:0}main button{cursor:pointer}
      main button:disabled{opacity:.65}main :is(#f button,.language-switcher button[aria-pressed=true]){background:#92d5ff;color:#091328}
      main #f button{margin-top:16px;min-height:50px}main #s{font-family:inherit;line-height:1.5;margin:6px 0 0;white-space:pre-line}
      main .err{color:#ffb6b6}main .ok{color:#87e89c}main .busy{color:#ffe19b}
    </style>`);
    heading.textContent = ssid.value ? "Зміна Wi-Fi" : "Перше підключення";
    heading.insertAdjacentHTML("afterend", `<ol><li>Мережа</li><li>З’єднання</li><li>Відкрити панель</li></ol>`);
    intro.textContent = networks ? "Обери мережу 2,4 ГГц або введи її назву." : "Введи назву мережі 2,4 ГГц та її пароль.";
    const hint = document.createElement("p");
    hint.className = "hint";
    form.before(hint);
    const help = ssid.value ? "Попередня мережа збережеться, якщо підключення не вдасться." : "Залишайся в мережі AlarmMini, навіть якщо телефон повідомляє, що немає інтернету.";
    const steps = main.querySelectorAll("li");
    status.setAttribute("role", "status");
    ssid.autocapitalize = "none";
    ssid.spellcheck = false;
    let step;
    function showStep(next) {
      if (step === next) return;
      step = next;
      steps.forEach((item, i) => i === step ? item.setAttribute("aria-current", "step") : item.removeAttribute("aria-current"));
      form.hidden = step === 2;
      text(hint, step === 2 ? "Підключи телефон до тієї ж мережі й відкрий адресу нижче." : help);
      if (networks) {
        networks.style.display = step === 2 ? "none" : "";
        main.querySelector(".row").style.display = step === 2 ? "none" : "";
      }
      intro.hidden = step === 2;
    }
    showStep(0);
    form.addEventListener("submit", () => showStep(1));
    new MutationObserver(() => {
      if (status.classList.contains("ok")) showStep(2);
      else if (status.classList.contains("err") || (step === 2 && status.classList.contains("busy"))) showStep(0);
    }).observe(status, { attributes:true, attributeFilter:["class"] });
  }

  async function init(embeddedCatalogs) {
    try {
      if (embeddedCatalogs) {
        translate = window.AlarmLocale.createTranslator(embeddedCatalogs);
        setupPortal();
      }
      else {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const [ua, en] = await Promise.all(["ua", "en"].map(async name => {
            const response = await fetch(`/locales/${name}.json`, { signal: controller.signal });
            if (!response.ok) throw new Error("Could not load language file");
            return response.json();
          }));
          translate = window.AlarmLocale.createTranslator({ ua, en });
        } finally { clearTimeout(timer); }
      }
    } catch (error) {
      console.error("[language]", error);
      document.querySelectorAll('[data-locale="en"]').forEach(button => { button.disabled = true; button.title = "English could not load. Reload to retry."; });
      return;
    }
    let saved = "ua";
    try { saved = localStorage.getItem(window.AlarmLocale.STORAGE_KEY); } catch { /* Default to Ukrainian. */ }
    document.querySelectorAll("[data-locale]").forEach(button => button.addEventListener("click", () => select(button.dataset.locale)));
    select(saved);
  }
  window.AlarmI18n = { init, t, text, attribute, html, localize };
})();