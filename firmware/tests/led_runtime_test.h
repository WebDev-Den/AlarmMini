#pragma once
#include <ctime>
#include <cmath>
#include "logger.h"

using std::max;
template <typename T> T constrain(T x, T lo, T hi) { return min(max(x, lo), hi); }
#include "animations.h"

// Exercise actual HTTP calibration handlers and the complete frame selection
// path with a simulated clock, network and pixel strip, not just color math.
namespace ledTest {
constexpr float PI = 3.14159265f;
AlertState gAlerts[REGIONS_COUNT]{};
unsigned long gRegionStateChangedAt[REGIONS_COUNT]{};
bool gMqttConnected = true, gInternetConnected = true, gFetchOk = true;
bool fresh = true;
bool alertsDataFresh() { return fresh; }
void alertsAutonomousHealthTick() {}
bool ensureAuthorized() { return true; }
struct CalibrationServer {
    int index = 0;
    int toInt() const { return index; }
    CalibrationServer& arg(const char*) { return *this; }
    void send(int code, const char*, const char*) { assert(code == 200); }
} gServer;
struct LedStrip {
    uint32_t colors[MAX_LEDS]{};
    uint8_t brightness = 0;
    void begin() {}
    void clear() { memset(colors, 0, sizeof(colors)); }
    void setBrightness(uint8_t value) { brightness = value; }
    uint32_t Color(int r, int g, int b) { return (r << 16) | (g << 8) | b; }
    void setPixelColor(int i, uint32_t color) { colors[i] = color; }
} strip;
void ledsShowIfChanged(bool = false) {}
#include "led_under_test.h"

void run() {
    static_assert(sizeof(unsigned long) == 4, "Match device clock width");
    gConfig.ledCount = 2;
    gConfig.ledRegion[0] = 0;
    gConfig.ledRegion[1] = 1;
    gConfig.night.enabled = false;
    gConfig.dayMode.alertColor = {255, 0, 0, 255};
    gConfig.dayMode.clearColor = {0, 255, 0, 255};
    fakeMillis = 100; ledsHandle();
    assert(strip.brightness > 0 && strip.brightness < 255);
    fakeMillis = 0xFFFF0000UL;
    handleCalibrateLed(); ledsHandle();
    assert(gCalibrationActive && strip.colors[0] == 0xFFFFFF);
    fakeMillis += 90000;
    gServer.index = 1;
    handleCalibrateLed();
    gAlerts[0] = 1; gRegionStateChangedAt[0] = fakeMillis;
    fakeMillis += 119950; ledsHandle();
    assert(gCalibrationActive && strip.colors[1] == 0xFFFFFF);
    fakeMillis += 50; ledsHandle();
    assert(!gCalibrationActive && gCalibrationIndex == -1 && strip.colors[0] == 0xFF0000);
    handleCalibrateLed(); handleCalibrateDone();
    assert(!gCalibrationActive && gCalibrationIndex == -1);
    puts("PASS calibration: renewed lease across wrap, idle timeout restores current alert, manual exit");

    // Expire both types of change while the clear animation straddles wrap.
    fakeMillis = 0xFFFFFF00UL;
    gRegionStateChangedAt[0] = gRegionStateChangedAt[1] = fakeMillis;
    fakeMillis += 500; ledsHandle();
    assert(strip.brightness == 255); // wrap is not a second power-on
    assert(hasRecentClearAnimation(fakeMillis) && strip.colors[0] != 0xFF0000);
    fakeMillis += ALERT_CLEAR_HOLD_MS; ledsHandle();
    assert(!hasRecentClearAnimation(fakeMillis) && strip.colors[0] == 0xFF0000);
    fakeMillis = 0xFFFFFF80UL; ledsHandle(); // same millis value range, one cycle later
    assert(!hasRecentClearAnimation(fakeMillis) && strip.colors[0] == 0xFF0000);
    puts("PASS LED transitions: no replay after a complete timer cycle");

    // A connected broker is not proof that any publisher is still alive.
    fresh = false; fakeMillis += 2000; ledsHandle();
    assert(strip.colors[0] == 0x0F0000 && gAlerts[0] == 1);
    gAlerts[0] = 0; fakeMillis += 50; ledsHandle();
    assert(strip.colors[0] == 0x000F00); // retained, not live idle animation
    gAlerts[0] = 1; gMqttConnected = false; fresh = true;
    fakeMillis += 50; ledsHandle();
    assert(strip.colors[0] == 0xFF0000); // live HTTPS takes over
    fresh = false; WiFi.state = 0; gConfig.offline.autonomousSeconds = 60;
    fakeMillis += 50; ledsHandle();
    assert(strip.colors[0] == 0x0F0000);
    fakeMillis += 60000; ledsHandle();
    assert(strip.colors[0] > 0 && strip.colors[0] < 0x0F0000 && gAlerts[0] == 1);
    gConfig.dayMode.alertColor.a = 0; fakeMillis += 50; ledsHandle();
    assert(strip.colors[0] == 0);
    puts("PASS LED freshness: silent broker, retained active/idle, live reserve, offline pulse, dark color");

    gFetchOk = false; gAlerts[0] = 0; fakeMillis += 50; ledsHandle();
    assert(strip.colors[0] == 0 && strip.colors[1] == 0);
    WiFi.state = WL_CONNECTED; fakeMillis += 50; ledsHandle();
    assert(strip.colors[0] == 0 && strip.colors[1] == 0);
    puts("PASS no snapshot: uninitialized states never light the configured clear color");
}
} // namespace ledTest
