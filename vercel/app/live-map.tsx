"use client";

import { useEffect, useRef, useState } from "react";
import { ALERTS_URL, MAX_AGE, snapshot, type Reading } from "./live-alerts";
import { useLanguage } from "./language-provider";

const regions = {
  ua: ["Вінницька", "Волинська", "Дніпропетровська", "Донецька", "Житомирська", "Закарпатська", "Запорізька", "Івано-Франківська", "Київ і область", "Кіровоградська", "Луганська", "Львівська", "Миколаївська", "Одеська", "Полтавська", "Рівненська", "Сумська", "Тернопільська", "Харківська", "Херсонська", "Хмельницька", "Черкаська", "Чернівецька", "Чернігівська", "АР Крим"],
  en: ["Vinnytsia", "Volyn", "Dnipropetrovsk", "Donetsk", "Zhytomyr", "Zakarpattia", "Zaporizhzhia", "Ivano-Frankivsk", "Kyiv and region", "Kirovohrad", "Luhansk", "Lviv", "Mykolaiv", "Odesa", "Poltava", "Rivne", "Sumy", "Ternopil", "Kharkiv", "Kherson", "Khmelnytskyi", "Cherkasy", "Chernivtsi", "Chernihiv", "Crimea"],
};
const meanings = {
  ua: ["Без активної тривоги", "Тривога по області", "Дрони по області", "Обидва рівні загрози", "Тривога в частині області", "Дрони в частині області", "Немає даних"],
  en: ["No active alert", "Region-wide alert", "Drone threat across region", "Both threat levels", "Local alert", "Local drone threat", "No data"],
};
const width = 1190, height = 798;
// A presentation default only. Never turn an uncovered cell into a live alert.
const CRIMEA = 24;
function lightIndex(state: number | null, index: number) {
  return state ?? (index === CRIMEA ? 1 : 6);
}
// Daylight palette with a neutral, unlit diffuser for missing data. Precompute a
// 256-entry light curve for each level instead of recalculating every pixel.
const colors = [[12,214,92],[255,22,14],[255,145,6],[255,83,5],[254,44,50],[255,200,12],[95,113,138]];
const curves = colors.map(([r,g,b], level) => Array.from({length:256}, (_,i) => {
  const light = i / 255;
  const white = level === 6 ? 0 : 96 * light ** 5;
  return [r,g,b].map(channel => channel * (.21 + light * .98) + white);
}));

type Surface = { texture: ImageData; cells: Uint8ClampedArray };

async function loadSurface(): Promise<Surface> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", {willReadFrequently:true});
  if (!ctx) throw new Error("canvas");
  const images = await Promise.all(["/am-texture.webp", "/am-cells.png"].map(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error("surface");
    return image;
  }));
  ctx.drawImage(images[0],0,0);
  const texture = ctx.getImageData(0,0,width,height);
  // Lossless index mask projected from the model's actual WS2812b STL section.
  // Zero leaves the stand and transparency untouched; 1..25 are LED regions.
  ctx.drawImage(images[1],0,0);
  const pixels = ctx.getImageData(0,0,width,height).data;
  const cells = new Uint8ClampedArray(width * height);
  for (let i=0; i<cells.length; i++) cells[i] = pixels[4*i];
  return {texture,cells};
}

function renderLight(canvas: HTMLCanvasElement, surface: Surface, states: Reading["states"]) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const frame = ctx.createImageData(width,height);
  const data = frame.data;
  data.set(surface.texture.data);
  const lookup = states.map((state, index) => curves[lightIndex(state, index)]);
  for (let i=0; i<surface.cells.length; i++) {
    const cell = surface.cells[i];
    if (!cell) continue;
    const offset = i * 4;
    const rgb = lookup[cell-1][data[offset]];
    data[offset] = rgb[0];
    data[offset+1] = rgb[1];
    data[offset+2] = rgb[2];
  }
  ctx.putImageData(frame,0,0);
}

function useAlerts() {
  const [reading,setReading] = useState<Reading | null>();
  useEffect(() => {
    let controller: AbortController | undefined;
    let expiry: number | undefined;
    let lastTime = 0;
    let lastKey = "";
    let lastStates: Reading["states"] = [];
    function offline() {
      controller?.abort();
      controller = undefined;
      window.clearTimeout(expiry);
      setReading(null);
    }
    async function refresh() {
      if (document.hidden || controller) return;
      const request = new AbortController();
      controller = request;
      try {
        const response = await fetch(ALERTS_URL, {
          credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
        });
        const payload = response.status === 200 ? await response.json() : null;
        if (request.signal.aborted) return;
        const next = snapshot(payload, Date.now());
        if (!next || next.time < lastTime) return offline();
        const key = next.states.join(",");
        if (lastTime === next.time && lastKey !== key) return offline();
        if (lastKey !== key) lastStates = next.states;
        lastKey = key;
        lastTime = next.time;
        setReading({time:next.time,states:lastStates});
        window.clearTimeout(expiry);
        expiry = window.setTimeout(() => setReading(null), Math.min(MAX_AGE, lastTime+MAX_AGE-Date.now()));
      } catch {
        if (!request.signal.aborted) offline();
      } finally {
        if (controller === request) controller = undefined;
      }
    }
    function visibility() {
      if (document.hidden) offline();
      else void refresh();
    }
    void refresh();
    const timer = window.setInterval(refresh,30000);
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("offline",offline);
    window.addEventListener("online",refresh);
    return () => {
      controller?.abort();
      window.clearTimeout(expiry);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",visibility);
      window.removeEventListener("offline",offline);
      window.removeEventListener("online",refresh);
    };
  },[]);
  return reading;
}

const dark: Reading["states"] = Array(25).fill(null);
export function LiveMap() {
  const {locale} = useLanguage();
  const en = locale === "en";
  const reading = useAlerts();
  const states = reading?.states ?? dark;
  const photo = useRef<HTMLCanvasElement>(null);
  const [surface, setSurface] = useState<Surface | null>();
  const [selected,setSelected] = useState(-1);
  useEffect(() => {
    let active = true;
    loadSurface().then(value => { if (active) setSurface(value); }, () => { if (active) setSurface(null); });
    return () => {active = false;};
  },[]);
  useEffect(() => {
    if (surface && photo.current) renderLight(photo.current,surface,states);
  },[surface,states]);
  const time = reading && new Intl.DateTimeFormat(en ? "en-GB" : "uk-UA", {
    timeZone:"Europe/Kyiv",hour:"2-digit",minute:"2-digit",second:"2-digit",
  }).format(reading.time);
  const describe = (i: number) => {
    const label = i === CRIMEA && states[i] === null
      ? (en ? "Red by default" : "Червоний за замовчуванням")
      : meanings[locale][states[i] ?? 6];
    return `${regions[locale][i]} · ${label}`;
  };
  return <>
    <div className="product-shot">
      <img src="/am-texture.webp" width={width} height={height} fetchPriority="high" alt={en ? "AlarmMini map of Ukraine" : "Карта України AlarmMini"} />
      <canvas width={width} height={height} aria-hidden="true" ref={photo}
        onPointerLeave={() => setSelected(-1)}
        onPointerMove={event => {
          if (!surface || event.pointerType === "touch") return;
          const box = event.currentTarget.getBoundingClientRect();
          const x = Math.floor((event.clientX-box.left)*width/box.width);
          const y = Math.floor((event.clientY-box.top)*height/box.height);
          setSelected(surface.cells[y*width+x]-1);
        }} />
      {selected >= 0 && <span className="cell-caption" aria-hidden="true">{describe(selected)}</span>}
    </div>
    <div className="live-info">
      <div className="light-meta">
        <span className="light-status" data-live={!!reading} role="status">
          {reading ? (en ? `Data at ${time} Kyiv` : `Дані на ${time} за Києвом`) : reading === undefined ? (en ? "Checking alerts…" : "Перевіряємо тривоги…") : (en ? "No current data" : "Актуальних даних немає")}
        </span>
        <a href="https://tryvoha.online/" target="_blank" rel="noreferrer">Tryvoha.online ↗</a>
      </div>
      <details className="light-details">
        <summary>{en ? "Alerts by region" : "Тривоги за областями"}</summary>
        <ul>{regions[locale].map((name,i) => <li key={name}>
          <i aria-hidden="true" style={{backgroundColor:`rgb(${colors[lightIndex(states[i], i)].join(",")})`}} />{describe(i)}
        </li>)}</ul>
        <span>{en ? "Grouped by region. Crimea is not covered. Data: " : "Дані згруповано за областями. Крим не охоплено. Ліцензія даних: "}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a></span>
      </details>
      <small>{en ? "Crimea is red by default, not a live reading. Follow official alerts." : "Червоний колір АР Крим задано за замовчуванням. Це не сигнал тривоги. Стеж за офіційними сповіщеннями."}</small>
    </div>
  </>;
}
