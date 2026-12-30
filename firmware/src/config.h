#pragma once
#include <Arduino.h>
#define AP_NAME     "AlarmMap-Setup"
#define AP_PASSWORD ""
#ifndef LED_PIN
#define LED_PIN    5
#endif
#define MAX_LEDS   27

#define MQTT_HOST_MAXLEN  64
#define MQTT_TOPIC_MAXLEN 64
#define MQTT_USER_MAXLEN  32
#define MQTT_PASS_MAXLEN  32
constexpr char DEFAULT_MQTT_TOPIC[] = "ukraine/alarm/map/full_v2";
#define WIFI_SSID_MAXLEN  64
#define WIFI_PASS_MAXLEN  64
#define NTP_SERVER_MAXLEN 64
#define ADMIN_PASS_MAXLEN 32
#define FIRMWARE_VERSION  "2.1.10"

#define REGIONS_COUNT 25


#ifndef ALARMMINI_FEATURE_WIFI_SCAN_PORTAL
#if defined(ESP8266)
#define ALARMMINI_FEATURE_WIFI_SCAN_PORTAL 0
#else
#define ALARMMINI_FEATURE_WIFI_SCAN_PORTAL 1
#endif
#endif

const char* const REGIONS[REGIONS_COUNT] = {
    "Вінницька область",         // 0
    "Волинська область",         // 1
    "Дніпропетровська область",  // 2
    "Донецька область",          // 3
    "Житомирська область",       // 4
    "Закарпатська область",      // 5
    "Запорізька область",        // 6
    "Івано-Франківська область", // 7
    "Київська область",          // 8
    "Кіровоградська область",    // 9
    "Луганська область",         // 10
    "Львівська область",         // 11
    "Миколаївська область",      // 12
    "Одеська область",           // 13
    "Полтавська область",        // 14
    "Рівненська область",        // 15
    "Сумська область",           // 16
    "Тернопільська область",     // 17
    "Харківська область",        // 18
    "Херсонська область",        // 19
    "Хмельницька область",       // 20
    "Черкаська область",         // 21
    "Чернівецька область",       // 22
    "Чернігівська область",      // 23
    "Автономна Республіка Крим"  // 24
};

struct Color      { uint8_t r, g, b, a; };
struct ModeConfig { Color alertColor; Color clearColor; };
using AlertState = uint8_t;
constexpr uint8_t MAX_CUSTOM_STATES = 16;
struct StateColorConfig { AlertState state; Color day; Color night; };
enum AnimationEffectType : uint8_t {
    ANIM_STATIC = 0,
    ANIM_PULSE,
    ANIM_BREATH,
    ANIM_WAVE,
    ANIM_SCANNER,
    ANIM_BLINK,
    ANIM_FLAG,
    ANIM_SPARKLE,
    ANIM_WIPE,
    ANIM_FADE,
    ANIM_EFFECT_COUNT
};

struct AnimationConfig {
    uint8_t effect;
    uint8_t speed;
    uint8_t scale;
    uint8_t size;
    uint8_t maxBrightness;
    bool    enabled;
};

enum MapVisualState : uint8_t {
    MAP_STATE_STARTUP = 0,
    MAP_STATE_AP_MODE,
    MAP_STATE_INTERNET_LOST,
    MAP_STATE_MQTT_LOST,
    MAP_STATE_IDLE,
    MAP_STATE_COUNT
};

struct StateAnimationBinding {
    MapVisualState state;
    const char* label;
    AnimationConfig config;
};

constexpr uint16_t ALERT_CLEAR_HOLD_MS = 30000;
constexpr uint8_t SYSTEM_EFFECTS_MAX_BRIGHTNESS = 15;
constexpr uint8_t NIGHT_BRIGHTNESS_SAFE_CAP = 150;

constexpr float STARTUP_ANIMATION_SWEEP_MS = 1700.0f;
constexpr float STARTUP_ANIMATION_TAIL_LENGTH = 5.8f;
constexpr float STARTUP_ANIMATION_BRIGHTNESS_POWER = 1.35f;
constexpr uint16_t STARTUP_ANIMATION_FRAME_MS = 30;
constexpr uint16_t STARTUP_ANIMATION_TAIL_EXTRA_MS = 1200;

constexpr float AP_ANIMATION_PHASE_SPEED = 0.425f;
constexpr float AP_ANIMATION_MIN_BRIGHTNESS = 0.22f;
constexpr float AP_ANIMATION_BRIGHTNESS_RANGE = 0.78f;
constexpr uint16_t AP_ANIMATION_FRAME_MS = 40;

// Main animation presets for map states.
// Change effect/speed/scale/size/maxBrightness here instead of the web UI.
constexpr StateAnimationBinding STATE_ANIMATIONS[MAP_STATE_COUNT] = {
    {MAP_STATE_STARTUP, "startup",       {ANIM_SCANNER, 6, 100, 5, SYSTEM_EFFECTS_MAX_BRIGHTNESS, true}},
    {MAP_STATE_AP_MODE, "apMode",        {ANIM_WAVE,    5, 100, 7, SYSTEM_EFFECTS_MAX_BRIGHTNESS, true}},
    {MAP_STATE_INTERNET_LOST, "internetLost", {ANIM_SCANNER, 6, 100, 5, SYSTEM_EFFECTS_MAX_BRIGHTNESS, true}},
    {MAP_STATE_MQTT_LOST, "mqttLost",    {ANIM_BLINK,   5, 100, 4, SYSTEM_EFFECTS_MAX_BRIGHTNESS, true}},
    {MAP_STATE_IDLE, "idle",             {ANIM_STATIC,  4,  80, 4, SYSTEM_EFFECTS_MAX_BRIGHTNESS, true}},
};

inline AnimationConfig animationForState(MapVisualState state) {
    for (uint8_t i = 0; i < MAP_STATE_COUNT; i++) {
        if (STATE_ANIMATIONS[i].state == state) return STATE_ANIMATIONS[i].config;
    }
    return STATE_ANIMATIONS[0].config;
}

struct NightConfig {
    bool    enabled;
    uint8_t startHour, startMinute;
    uint8_t endHour,   endMinute;
    uint8_t maxBrightness;      // 0-255: макс яскравість в ночі (обмеження)
    bool    pulseOnAlert;       // Пульсація при ТРИВОЗІ вночі
    bool    pulseOnClear;       // Пульсація при ВІДБОЮ вночі
};

struct BlinkConfig {
    bool    enabled;         // Мигання при втраті MQTT увімкнено?
    uint8_t dayIntensity;    // 0-100: інтенсивність мигання вдень
    uint8_t nightIntensity;  // 0-100: інтенсивність мигання вночі
};
// Retained only to round-trip old backups; no audio driver or runtime uses it.
struct LegacySoundConfig {
    bool    enabled;
    uint8_t dayVolume, nightVolume;
    bool    regions[REGIONS_COUNT];
};
struct OfflineConfig {
    uint16_t autonomousSeconds;
    uint8_t pulseAmplitudePct;   // 0-100: accent pulse amplitude for ALERT/CLEAR transitions
    uint16_t pulseDurationMs;    // duration of accent pulse envelope
    uint8_t pulseSpeedPct;       // 20-220: pulse speed multiplier (%)
    uint8_t pulseContrastPct;    // 0-100: pulse dynamic contrast
};

struct AppConfig {
    int8_t       ledRegion[MAX_LEDS];
    uint8_t      ledCount;
    ModeConfig   dayMode;
    ModeConfig   nightMode;
    uint8_t      stateColorCount;
    StateColorConfig stateColors[MAX_CUSTOM_STATES];
    NightConfig  night;
    bool hasLegacySoundConfig;
    LegacySoundConfig legacySound;
    OfflineConfig offline;
    BlinkConfig  blink;        // Налаштування мигання при втраті MQTT
    // MQTT — всі налаштування через веб-інтерфейс
    char         wifiSsid[WIFI_SSID_MAXLEN];
    char         wifiPass[WIFI_PASS_MAXLEN];
    char         mqttHost[MQTT_HOST_MAXLEN];
    char         fallbackUrl[256];
    char         fallbackToken[512];
    uint16_t     mqttPort;
    char         mqttTopic[MQTT_TOPIC_MAXLEN];
    char         mqttUser[MQTT_USER_MAXLEN];
    char         mqttPass[MQTT_PASS_MAXLEN];
    char         ntpServer1[NTP_SERVER_MAXLEN];
    char         ntpServer2[NTP_SERVER_MAXLEN];
    char         ntpServer3[NTP_SERVER_MAXLEN];
    char         timeZone[48];
    char         adminPassword[ADMIN_PASS_MAXLEN];
    uint16_t     logMask;
};

inline Color colorForAlertState(const AppConfig &config, AlertState state, bool night) {
    const ModeConfig &mode = night ? config.nightMode : config.dayMode;
    if (state == 0) return mode.clearColor;
    if (state > 1) {
        for (uint8_t i = 0; i < config.stateColorCount; ++i) {
            if (config.stateColors[i].state == state)
                return night ? config.stateColors[i].night : config.stateColors[i].day;
        }
    }
    return mode.alertColor; // Unconfigured codes must not look like an all-clear.
}
