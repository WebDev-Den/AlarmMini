#pragma once
#include <Adafruit_NeoPixel.h>
#include <time.h>
#include "config.h"
#include "storage.h"
#include "alerts.h"
#include "logger.h"
#include "animations.h"
#include "led_frame_cache.h"

Adafruit_NeoPixel strip(MAX_LEDS, LED_PIN, NEO_GRB + NEO_KHZ800);
static LedFrameCache<MAX_LEDS * 3U> gLedFrameCache;

void ledsShowIfChanged(bool force = false) {
    if (gLedFrameCache.shouldSend(strip.getPixels(), millis(), force)) strip.show();
}

static constexpr unsigned long LED_FRAME_INTERVAL_MS = 33UL;
static constexpr unsigned long LED_SOFTSTART_MS = 1500UL;
static uint8_t gStartupBrightness = 255;
static constexpr unsigned long INTERNET_OFFLINE_AUTONOMOUS_DEFAULT_MS = 60000UL;
static unsigned long gLastLedFrameAt = 0;
static unsigned long gInternetOfflineSinceMs = 0;
static bool gInternetOfflineTracked = false;

bool gCalibrationActive = false;
int  gCalibrationIndex = -1;
static constexpr unsigned long CALIBRATION_IDLE_MS = 120000UL;
static unsigned long gCalibrationLastStepAt = 0;

static void endCalibration() {
    gCalibrationActive = false;
    gCalibrationIndex = -1;
}

bool isNightMode() {
    if (!gConfig.night.enabled) return false;

    time_t now = time(nullptr);
    struct tm* tinfo = localtime(&now);
    if (!tinfo) return true;
    if (tinfo->tm_year < 120) return true;

    int currentMins = tinfo->tm_hour * 60 + tinfo->tm_min;
    int startMins   = gConfig.night.startHour * 60 + gConfig.night.startMinute;
    int endMins     = gConfig.night.endHour * 60 + gConfig.night.endMinute;

    if (startMins < endMins)
        return (currentMins >= startMins && currentMins < endMins);
    return (currentMins >= startMins || currentMins < endMins);
}

void ledsInit() {
    strip.begin();
    strip.clear();
    ledsShowIfChanged(true);
    LOG_INFO(LOG_CAT_SYSTEM, "LEDs initialized");
}

int countAssignedLeds() {
    int count = 0;
    for (int i = 0; i < gConfig.ledCount; i++) {
        if (gConfig.ledRegion[i] >= 0 && gConfig.ledRegion[i] < REGIONS_COUNT) count++;
    }
    return max(count, 1);
}

int assignedIndexForLed(int ledIndex) {
    int slot = 0;
    for (int i = 0; i <= ledIndex && i < gConfig.ledCount; i++) {
        if (gConfig.ledRegion[i] >= 0 && gConfig.ledRegion[i] < REGIONS_COUNT) {
            if (i == ledIndex) return slot;
            slot++;
        }
    }
    return 0;
}

Color currentAlertColor(bool night) {
    return night ? gConfig.nightMode.alertColor : gConfig.dayMode.alertColor;
}

Color currentClearColor(bool night) {
    return night ? gConfig.nightMode.clearColor : gConfig.dayMode.clearColor;
}

Color ukraineBlueColor(uint8_t alpha = 255) {
    return {0, 87, 184, alpha};
}

Color ukraineYellowColor(uint8_t alpha = 255) {
    return {255, 215, 0, alpha};
}

uint8_t modeBrightnessLimit(bool night) {
    return night ? min<uint8_t>(gConfig.night.maxBrightness, gStartupBrightness) : gStartupBrightness;
}

Color capColorForMode(Color color, bool night) {
    color.a = min<uint8_t>(color.a, modeBrightnessLimit(night));
    return color;
}

Color capColorForAnimation(Color color, const AnimationConfig& cfg, bool night) {
    color = capColorForMode(color, night);
    color.a = min<uint8_t>(color.a, cfg.maxBrightness);
    return color;
}

// Apply the marker only after rendering the map. Never overwrite an active
// region, including duplicate LEDs and the last known state during an outage.
void finishMapFrame(bool night) {
    if (gCalibrationActive) {
        const uint8_t level = modeBrightnessLimit(night);
        for (int i = 0; i < MAX_LEDS; ++i) {
            const int region = i < gConfig.ledCount ? gConfig.ledRegion[i] : -1;
            if (gFetchOk && region >= 0 && region < REGIONS_COUNT && gAlerts[region]) continue;
            strip.setPixelColor(i, i == gCalibrationIndex ? strip.Color(level, level, level) : 0);
        }
    }
    ledsShowIfChanged();
}

bool hasActiveAlerts() {
    for (int i = 0; i < REGIONS_COUNT; i++) {
        if (gAlerts[i]) return true;
    }
    return false;
}

bool hasRecentClearAnimation(unsigned long nowMs) {
    for (int i = 0; i < REGIONS_COUNT; i++) {
        if (!gAlerts[i] && gRegionStateChangedAt[i] > 0 && nowMs - gRegionStateChangedAt[i] < ALERT_CLEAR_HOLD_MS)
            return true;
    }
    return false;
}

void renderGlobalState(const AnimationConfig& cfg, const Color& primary, const Color& secondary) {
    int assignedCount = countAssignedLeds();
    unsigned long now = millis();
    bool night = isNightMode();
    Color safePrimary = capColorForAnimation(primary, cfg, night);
    Color safeSecondary = capColorForAnimation(secondary, cfg, night);

    for (int i = 0; i < gConfig.ledCount; i++) {
        int region = gConfig.ledRegion[i];
        if (region < 0 || region >= REGIONS_COUNT) {
            strip.setPixelColor(i, 0);
            continue;
        }
        int logicalIndex = assignedIndexForLed(i);
        strip.setPixelColor(i, animationColor(cfg, logicalIndex, assignedCount, now, safePrimary, safeSecondary));
    }

    for (int i = gConfig.ledCount; i < MAX_LEDS; i++) strip.setPixelColor(i, 0);
    ledsShowIfChanged();
}

float smoothstep01(float x) {
    x = constrain(x, 0.0f, 1.0f);
    return x * x * (3.0f - 2.0f * x);
}

bool pulseAllowedForState(bool alertState, bool night) {
    if (!night) return true;
    return alertState ? gConfig.night.pulseOnAlert : gConfig.night.pulseOnClear;
}

float fixedTransitionBrightness(unsigned long elapsedMs, bool alertState, bool night, int logicalIndex, int logicalCount) {
    const unsigned long durationMs = ALERT_CLEAR_HOLD_MS; // 30 seconds
    if (elapsedMs >= durationMs) {
        return 1.0f; // transition finished -> steady state
    }

    const float t = elapsedMs / 1000.0f;
    const float totalT = durationMs / 1000.0f;
    const float progress = min(1.0f, elapsedMs / (float)durationMs);
    const float startup = smoothstep01(min(1.0f, elapsedMs / 420.0f));
    const float finishMix = smoothstep01(progress); // towards steady by 30s
    const float pulseEnvelope = 1.0f - smoothstep01(progress); // pulse fades out

    const bool pulseAllowed = pulseAllowedForState(alertState, night);
    if (!pulseAllowed) {
        // Night pulse disabled in config -> smooth settle only (no oscillation)
        float base = night ? 0.34f : 0.42f;
        float settled = base * (1.0f - finishMix) + 1.0f * finishMix;
        float visible = 0.20f + (settled - 0.20f) * startup;
        return constrain(visible, 0.20f, 1.0f);
    }

    // Frequency goes from fast -> slow across the full 30s.
    const float freqStartHz = alertState ? 3.2f : 2.6f;
    const float freqEndHz = alertState ? 0.55f : 0.45f;
    const float k = (freqEndHz - freqStartHz) / totalT;
    float idxNorm = (logicalCount > 1) ? (logicalIndex / (float)(logicalCount - 1)) : 0.0f;

    // Integrated phase for linearly-changing frequency.
    const float phase = 6.2831853f * (freqStartHz * t + 0.5f * k * t * t) + idxNorm * 0.9f;
    float wave01 = 0.5f + 0.5f * sinf(phase);
    wave01 = alertState ? powf(wave01, 1.15f) : powf(wave01, 1.35f);

    const float levelMin = night ? (alertState ? 0.24f : 0.22f) : (alertState ? 0.30f : 0.28f);
    const float levelMax = night ? (alertState ? 0.92f : 0.84f) : (alertState ? 1.00f : 0.94f);
    const float pulseLevel = levelMin + (levelMax - levelMin) * wave01;

    // Fade oscillation out and settle to steady target by 30s.
    float mixed = pulseLevel * pulseEnvelope + 1.0f * (1.0f - pulseEnvelope);
    mixed = mixed * (1.0f - finishMix) + 1.0f * finishMix;

    // Keep visibility floor and avoid hard jump on transition start.
    float visible = 0.20f + (mixed - 0.20f) * startup;
    return constrain(visible, 0.20f, 1.0f);
}

// Smallest representable signal in the dominant channel(s). Black stays off.
uint32_t minimumAlertColor(uint8_t r, uint8_t g, uint8_t b) {
    const uint8_t peak = max(r, max(g, b));
    if (!peak) return 0;
    return (r == peak ? 0x010000UL : 0) | (g == peak ? 0x000100UL : 0) | (b == peak ? 1UL : 0);
}

uint32_t fixedAlertClearColor(
    const Color& target,
    bool night,
    unsigned long elapsedMs,
    bool alertState,
    int logicalIndex,
    int logicalCount,
    uint8_t extraMaxBrightness = 255) {
    Color active = target;
    const uint8_t modeCap = modeBrightnessLimit(night);
    // Respect all brightness constraints at once:
    // 1) global day/night mode cap
    // 2) state-specific cap from animation/profile
    // 3) explicit alpha from selected target color (UI-configured night/day color brightness)
    const uint8_t allowedMax = min<uint8_t>(min<uint8_t>(modeCap, extraMaxBrightness), target.a);
    if (allowedMax == 0) return 0;
    const uint8_t floorAlpha = max<uint8_t>(1, (uint8_t)(allowedMax * 0.20f));
    const float effectBrightness = fixedTransitionBrightness(elapsedMs, alertState, night, logicalIndex, logicalCount);

    // For alert/clear transition effects keep visibility stable:
    //  - never exceed allowed max brightness
    //  - never drop below 20% of allowed max during pulse envelope.
    active.a = (uint8_t)(allowedMax * effectBrightness);
    if (active.a < floorAlpha) active.a = floorAlpha;
    const uint32_t color = applyColorBrightness(active, 1.0f);
    return alertState && !color ? minimumAlertColor(target.r, target.g, target.b) : color;
}

uint32_t scalePackedColor(uint32_t color, float brightness) {
    brightness = constrain(brightness, 0.0f, 1.0f);
    uint8_t r = (color >> 16) & 0xFF;
    uint8_t g = (color >> 8) & 0xFF;
    uint8_t b = color & 0xFF;

    r = (uint8_t)(r * brightness);
    g = (uint8_t)(g * brightness);
    b = (uint8_t)(b * brightness);

    return ((uint32_t)r << 16) | ((uint32_t)g << 8) | (uint32_t)b;
}

float internetOfflinePulse(unsigned long nowMs, bool night) {
    const float minBrightness = night ? 0.08f : 0.40f;
    const float maxBrightness = night ? 0.22f : 0.68f;
    const float t = nowMs / 1000.0f;
    const float wave = 0.5f + 0.5f * sinf((2.0f * PI * t) / 3.2f);
    return minBrightness + wave * (maxBrightness - minBrightness);
}

float mqttOfflinePulse(unsigned long nowMs, bool night) {
    const float minBrightness = night ? 0.10f : 0.42f;
    const float maxBrightness = night ? 0.28f : 0.74f;
    const float phase = fmodf(nowMs / 1000.0f, 2.4f);

    auto pulseAt = [](float x, float center, float halfWidth) -> float {
        float distance = fabsf(x - center);
        if (distance >= halfWidth) return 0.0f;
        return 1.0f - (distance / halfWidth);
    };

    float pulse = max(pulseAt(phase, 0.20f, 0.16f), pulseAt(phase, 0.55f, 0.16f));
    pulse = pulse * pulse;
    return minBrightness + pulse * (maxBrightness - minBrightness);
}

uint32_t retainedStateColorForLed(int ledIndex, bool night, unsigned long now, const AnimationConfig& offlineCfg, int logicalCount) {
    int region = gConfig.ledRegion[ledIndex];
    if (region < 0 || region >= REGIONS_COUNT) {
        return 0;
    }
    int logicalIndex = assignedIndexForLed(ledIndex);

    const Color alertColor = colorForAlertState(gConfig, gAlerts[region], night);
    const Color clearColor = currentClearColor(night);

    bool alertState = gAlerts[region];
    bool recentClear = !alertState &&
        gRegionStateChangedAt[region] > 0 &&
        now - gRegionStateChangedAt[region] < ALERT_CLEAR_HOLD_MS;

    if (alertState) {
        unsigned long elapsed = gRegionStateChangedAt[region] > 0 ? now - gRegionStateChangedAt[region] : ALERT_CLEAR_HOLD_MS;
        return fixedAlertClearColor(alertColor, night, elapsed, true, logicalIndex, logicalCount, offlineCfg.maxBrightness);
    }

    if (recentClear) {
        unsigned long elapsed = gRegionStateChangedAt[region] > 0 ? now - gRegionStateChangedAt[region] : 0;
        return fixedAlertClearColor(clearColor, night, elapsed, false, logicalIndex, logicalCount, offlineCfg.maxBrightness);
    }

    Color baseClear = capColorForMode(clearColor, night);
    baseClear.a = min<uint8_t>(baseClear.a, offlineCfg.maxBrightness);
    return applyColorBrightness(baseClear, 1.0f);
}

void renderRetainedState(bool night, bool mqttLost) {
    const unsigned long now = millis();
    const AnimationConfig offlineCfg = animationForState(
        mqttLost ? MAP_STATE_MQTT_LOST : MAP_STATE_INTERNET_LOST
    );
    const int logicalCount = countAssignedLeds();

    for (int i = 0; i < gConfig.ledCount; i++) {
        uint32_t baseColor = retainedStateColorForLed(i, night, now, offlineCfg, logicalCount);
        strip.setPixelColor(i, baseColor);
    }

    for (int i = gConfig.ledCount; i < MAX_LEDS; i++) {
        strip.setPixelColor(i, 0);
    }

    finishMapFrame(night);
}

void renderRetainedStateWithPulse(bool night, bool mqttLost) {
    const unsigned long now = millis();
    const AnimationConfig offlineCfg = animationForState(
        mqttLost ? MAP_STATE_MQTT_LOST : MAP_STATE_INTERNET_LOST
    );
    const float pulseBrightness = mqttLost ? mqttOfflinePulse(now, night) : internetOfflinePulse(now, night);
    const int logicalCount = countAssignedLeds();

    for (int i = 0; i < gConfig.ledCount; i++) {
        uint32_t baseColor = retainedStateColorForLed(i, night, now, offlineCfg, logicalCount);
        const int region = gConfig.ledRegion[i];
        const bool alarm = region >= 0 && region < REGIONS_COUNT && gAlerts[region];
        uint32_t color = scalePackedColor(baseColor, pulseBrightness);
        if (alarm && baseColor && !color) {
            color = minimumAlertColor(baseColor >> 16, (baseColor >> 8) & 255, baseColor & 255);
        }
        strip.setPixelColor(i, color);
    }

    for (int i = gConfig.ledCount; i < MAX_LEDS; i++) {
        strip.setPixelColor(i, 0);
    }

    finishMapFrame(night);
}

void renderAlertClearState(bool night) {
    const Color alertColor = currentAlertColor(night);
    const Color clearColor = currentClearColor(night);
    unsigned long now = millis();
    int logicalCount = countAssignedLeds();

    for (int i = 0; i < gConfig.ledCount; i++) {
        int region = gConfig.ledRegion[i];
        if (region < 0 || region >= REGIONS_COUNT) {
            strip.setPixelColor(i, 0);
            continue;
        }

        // All nonzero codes use the same transition, with their own palette color.
        bool alertState = gAlerts[region] != 0;
        bool recentClear = !alertState &&
            gRegionStateChangedAt[region] > 0 &&
            now - gRegionStateChangedAt[region] < ALERT_CLEAR_HOLD_MS;

        uint32_t color = 0;
        if (alertState) {
            unsigned long elapsed = gRegionStateChangedAt[region] > 0 ? now - gRegionStateChangedAt[region] : ALERT_CLEAR_HOLD_MS;
            color = fixedAlertClearColor(colorForAlertState(gConfig, gAlerts[region], night), night,
                elapsed, true, assignedIndexForLed(i), logicalCount, 255);
        } else if (recentClear) {
            unsigned long elapsed = gRegionStateChangedAt[region] > 0 ? now - gRegionStateChangedAt[region] : 0;
            color = fixedAlertClearColor(clearColor, night, elapsed, false, assignedIndexForLed(i), logicalCount, 255);
        } else {
            int logicalIndex = assignedIndexForLed(i);
            color = animationColor(
                animationForState(MAP_STATE_IDLE),
                logicalIndex,
                logicalCount,
                now,
                capColorForAnimation(clearColor, animationForState(MAP_STATE_IDLE), night),
                capColorForAnimation(alertColor, animationForState(MAP_STATE_IDLE), night));
        }

        strip.setPixelColor(i, color);
    }

    for (int i = gConfig.ledCount; i < MAX_LEDS; i++) strip.setPixelColor(i, 0);
    finishMapFrame(night);
}

void ledsHandle() {
    const unsigned long now = millis();
    // Rate-limit animation only. A new region state must reach the strip
    // before the next loop can process a different packet or block on I/O.
    if (!gAlertsChanged && now - gLastLedFrameAt < LED_FRAME_INTERVAL_MS) {
        return;
    }
    gAlertsChanged = false;
    gLastLedFrameAt = now;

    // A completed transition must not appear recent again after millis() wraps.
    for (auto& changedAt : gRegionStateChangedAt) {
        if (changedAt && now - changedAt >= ALERT_CLEAR_HOLD_MS) changedAt = 0;
    }

    bool night = isNightMode();

    // Apply soft start and night limits as caps before RGB quantization.
    // A second multiplier in the NeoPixel driver can turn a dim alarm off.
    static bool softStartComplete = false;
    if (now >= LED_SOFTSTART_MS) softStartComplete = true;
    gStartupBrightness = softStartComplete
        ? 255
        : (uint8_t)max(20UL, (now * 255UL) / LED_SOFTSTART_MS);

    // A closed tab or a lost phone connection may never send /done. Leave the
    // draft untouched and resume the latest map in this same frame.
    if (gCalibrationActive && now - gCalibrationLastStepAt >= CALIBRATION_IDLE_MS) {
        endCalibration();
    }
    if (gCalibrationActive && (!gFetchOk || !hasActiveAlerts())) {
        finishMapFrame(night);
        return;
    }

    bool internetLost = (!gInternetConnected || WiFi.status() != WL_CONNECTED);
    if (internetLost) {
        alertsAutonomousHealthTick();
        if (!gInternetOfflineTracked) {
            gInternetOfflineTracked = true;
            gInternetOfflineSinceMs = now;
            LOG_WARN(LOG_CAT_INTERNET, "Internet offline: autonomous retain mode started");
        }
    } else {
        gInternetOfflineTracked = false;
    }
    // No live packet or saved snapshot yet: zero-initialized states are not
    // an all-clear. Setup and calibration have their own indicators.
    if (!gFetchOk) {
        strip.clear();
        ledsShowIfChanged();
        return;
    }
    // Freshness belongs to the map, not the connection: the broker may be
    // silent, and a live HTTP reserve is valid even while MQTT is offline.
    if (alertsDataFresh()) {
        if (hasActiveAlerts() || hasRecentClearAnimation(now)) {
            renderAlertClearState(night);
        } else {
            renderGlobalState(animationForState(MAP_STATE_IDLE), ukraineBlueColor(), ukraineYellowColor());
        }
        return;
    }

    if (internetLost) {
        const unsigned long offlineElapsed = now - gInternetOfflineSinceMs;
        const unsigned long autonomousWindowMs = gConfig.offline.autonomousSeconds > 0
            ? (unsigned long)gConfig.offline.autonomousSeconds * 1000UL
            : INTERNET_OFFLINE_AUTONOMOUS_DEFAULT_MS;
        if (offlineElapsed < autonomousWindowMs) {
            renderRetainedState(night, false);
        } else {
            renderRetainedStateWithPulse(night, false);
        }
        return;
    }

    alertsAutonomousHealthTick();
    renderRetainedState(night, true);
}
