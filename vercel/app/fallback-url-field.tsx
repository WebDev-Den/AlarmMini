"use client";
import { useLanguage } from "./language-provider";
import { useEffect, useRef, useState } from "react";
import { verifyFallbackEndpoint } from "./fallback-settings";

export function FallbackUrlField({ id, value, onChange, token = "", firmwareVersion = "", httpOnly = false, disabled = false }: {
  id: string; value: string; onChange: (value: string) => void; token?: string; firmwareVersion?: string; httpOnly?: boolean; disabled?: boolean;
}) {
  const { t, locale } = useLanguage();
  const incompatible = httpOnly && /^https:/i.test(value.trim());
  const [result, setResult] = useState<{ kind: "idle" | "checking" | "success" | "error"; message: string }>({ kind: "idle", message: "" });
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setResult({ kind: "idle", message: "" });
    return () => pending.current?.abort();
  }, [value, token, firmwareVersion, httpOnly]);
  async function check() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setResult({ kind: "checking", message: "Перевіряємо доступність і 25 станів областей…" });
    try {
      await verifyFallbackEndpoint(value, token, controller.signal, firmwareVersion);
      if (!controller.signal.aborted) setResult({ kind: "success", message: "Перевірено: HTTP 200, 25 станів сумісні з вибраною прошивкою. URL можна записати в плату." });
    } catch (error) {
      if (!controller.signal.aborted) setResult({ kind: "error", message: error instanceof Error ? error.message : "Не вдалося перевірити URL. Повтори спробу." });
    }
  }
  return <div className="fallback-field">
    <label htmlFor={id}>{t("Резервний URL")}<input id={id} name={id} type="url" autoComplete="off" spellCheck={false} maxLength={255} placeholder={httpOnly ? "http://example.com/alerts" : "https://example.com/alerts?token=…"} value={value} disabled={disabled} aria-describedby={`${id}-result ${id}-help`} aria-invalid={incompatible || result.kind === "error"} onChange={(event) => {
      pending.current?.abort(); setResult({ kind: "idle", message: "" }); onChange(event.target.value);
    }} /></label>
    {incompatible && <p role="alert">{locale === "en" ? "This ESP8266 release does not support HTTPS. Clear the field to continue." : "Ця версія для ESP8266 не підтримує HTTPS. Очисть поле, щоб продовжити."}</p>}
    {!httpOnly && !/^http:/i.test(value.trim()) && <p className="hint">{t("GET-запит. Додай токен безпосередньо в URL: ?token=…")}</p>}
    <button type="button" className="btn" disabled={disabled || incompatible || !value.trim() || result.kind === "checking"} onClick={() => void check()}>{t(result.kind === "checking" ? "Перевіряємо URL…" : "Перевірити URL")}</button>
    <p id={`${id}-result`} className={`fallback-check ${result.kind}`} role="status" aria-live="polite">{t(result.message)}</p>
    <p id={`${id}-help`} className="hint">{t("Перед записом перевіримо URL ще раз. Перевірка виконується з сервера сайту; доступність із мережі плати може відрізнятися.")}</p>
  </div>;
}
