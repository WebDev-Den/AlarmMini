#include <Arduino.h>
#include <time.h>
#include "platform_compat.h"

#include "logger.h"
#include "storage.h"
#include "alerts.h"
#include "leds.h"
#include "startup.h"
#include "app_webserver.h"
#include "uart_config.h"
#include "reset_trace.h"
#include "runtime_stats.h"
#include "wifi_diagnostics.h"
#include "timezones.h"
#if defined(ESP32)
#include <esp_log.h>
#endif

char gHostname[32];
unsigned long gLoopMaxDurationMs = 0;
unsigned long gLoopSlowCount = 0;
unsigned long gLoopIterationCount = 0;

static const char *ntpServerOrDefault(const char *configured, const char *fallback)
{
    return (configured && configured[0]) ? configured : fallback;
}

static void applyConfiguredTimeZone()
{
    static char appliedRule[128] = {};
    static char appliedZone[sizeof(gConfig.timeZone)] = {};
    static time_t lastChecked = 0;
    const time_t now = time(nullptr);
    if (now == lastChecked && strcmp(appliedZone, gConfig.timeZone) == 0) return;
    lastChecked = now;
    const char *rule = alarmTimeZones::ruleAt(gConfig.timeZone, now);
    if (!rule) rule = alarmTimeZones::ruleAt(alarmTimeZones::DEFAULT_ID, now);
    if (strcmp(appliedRule, rule) != 0) {
        setenv("TZ", rule, 1);
        tzset();
        snprintf(appliedRule, sizeof(appliedRule), "%s", rule);
    }
    snprintf(appliedZone, sizeof(appliedZone), "%s", gConfig.timeZone);
}

static void generateHardwareAdminPassword()
{
    static const char alphabet[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    uint8_t mac[6] = {0};
    WiFi.macAddress(mac);

    uint32_t hash = 2166136261UL;
    auto mix = [&](uint8_t value)
    {
        hash ^= value;
        hash *= 16777619UL;
    };

    for (uint8_t value : mac)
        mix(value);

    uint32_t chipId = platformUniqueId24();
    mix((chipId >> 0) & 0xFF);
    mix((chipId >> 8) & 0xFF);
    mix((chipId >> 16) & 0xFF);

    const char *salt = "AlarmMini";
    while (*salt)
        mix((uint8_t)*salt++);

    uint32_t state = hash ^ 0x9E3779B9UL;
    for (int i = 0; i < 8; i++)
    {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        gConfig.adminPassword[i] = alphabet[state & 31];
    }
    gConfig.adminPassword[8] = '\0';
}

void serialProtocolHandle()
{
    uartcfg::handle();
}

void setup()
{
#if defined(ESP32)
    CONSOLE_PORT.setRxBufferSize(2048);
#endif
    CONSOLE_PORT.begin(115200);
    yield();
#if defined(ESP32)
    // Keep COM protocol clean: suppress ESP-IDF runtime logs in normal operation.
    esp_log_level_set("*", ESP_LOG_NONE);
#endif

    loggerInit();
    uartcfg::init();

    LOG_INFO(LOG_CAT_SYSTEM, "AlarmMini firmware %s", FIRMWARE_VERSION);
    LOG_INFO(LOG_CAT_SYSTEM, "Reset reason: %s", platformResetReason().c_str());
    LOG_INFO(LOG_CAT_SYSTEM, "Reset info: %s", platformResetInfo().c_str());

#if defined(ESP8266)
    // A transient mount failure must never erase credentials and web assets.
    LittleFS.setConfig(LittleFSConfig(false));
#endif
    if (!LittleFS.begin())
    {
        LOG_ERROR(LOG_CAT_CONFIG, "FS init error. Try: pio run -t uploadfs");
    }
    else
    {
        LOG_INFO(LOG_CAT_CONFIG, "LittleFS ready");
    }
    resetTraceInit();
    resetTraceSetStage("storage_init");

    storageInit();
    loggerSetMask(gConfig.logMask);
    WiFi.persistent(false);
    wifiDiagnostics::init();
    // startupProvisioningHandle owns bounded retries, including during setup.
    WiFi.setAutoReconnect(false);

    platformDeviceHostname(gHostname, sizeof(gHostname));
    platformSetHostname(gHostname);
    generateHardwareAdminPassword();
    ledsInit();
    alertsLoadSnapshotOnce();
    if (gFetchOk && hasActiveAlerts()) ledsHandle();
    resetTraceSetStage("wifi_start");

    uint8_t ledCount = max((int)gConfig.ledCount, 1);
    startupWifiWithEffect(ledCount);
    resetTraceSetStage("wifi_ready");

#if !defined(ESP8266)
    if (MDNS.begin(gHostname))
    {
        MDNS.addService("http", "tcp", 80);
        LOG_INFO(LOG_CAT_SYSTEM, "mDNS http://%s.local", gHostname);
    }
#endif

    const char *ntp1 = ntpServerOrDefault(gConfig.ntpServer1, "pool.ntp.org");
    const char *ntp2 = ntpServerOrDefault(gConfig.ntpServer2, "time.nist.gov");
    const char *ntp3 = ntpServerOrDefault(gConfig.ntpServer3, "time.google.com");
    configTime(0, 0, ntp1, ntp2, ntp3);
    applyConfiguredTimeZone();

    LOG_INFO(LOG_CAT_SYSTEM, "NTP sync started: %s | %s | %s", ntp1, ntp2, ntp3);

    webserverInit();
    alertsFetch();
    resetTraceSetStage("runtime");
    uartcfg::sendDeviceInfo();

    LOG_INFO(LOG_CAT_SYSTEM, "Ready at http://%s", WiFi.localIP().toString().c_str());
    LOG_INFO(LOG_CAT_SYSTEM, "Version %s", FIRMWARE_VERSION);
}

void loop()
{
    const unsigned long loopStartedAt = millis();
    uartcfg::handle();
    startupProvisioningHandle();
    webserverHandle();
    applyConfiguredTimeZone();
    resetTraceHandle();
#if defined(ESP8266)
    if (gStationMdnsActive) MDNS.update();
#endif
    alertsHandle();
    // A disconnect in the same MQTT loop can immediately start a blocking GET.
    if (gAlertsChanged) ledsHandle();
    alertsFallbackTick();
    if (!startupShowProvisioningEffect(gConfig.ledCount))
        ledsHandle();
    yield();
    const unsigned long loopElapsed = millis() - loopStartedAt;
    gLoopIterationCount++;
    if (loopElapsed > gLoopMaxDurationMs)
        gLoopMaxDurationMs = loopElapsed;
    if (loopElapsed > 30UL)
        gLoopSlowCount++;
}
