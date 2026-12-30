#pragma once
#include "platform_compat.h"
#include <ArduinoJson.h>
#include <PubSubClient.h>
#include <atomic>
#include <lwip/dns.h>
#if defined(ESP32)
#include <lwip/tcpip.h>
#endif
#include "config.h"
#include "storage.h"
#include "logger.h"
#include "fallback_http.h"
#include "tryvoha_contract.h"

AlertState gAlerts[REGIONS_COUNT]     = {};
AlertState gMqttAlerts[REGIONS_COUNT] = {};
bool gFetchOk                       = false;
bool gAlertsChanged                 = false;
bool gMqttConnected                 = false;
bool gInternetConnected             = false;
bool gMqttDataStale                 = false;
bool gUsingFallbackSnapshot         = false;
bool gUsingHttpFallback             = false;
bool gUsingTryvohaFallback          = false;
time_t gTryvohaUpdatedAt            = 0;
static bool gTryvohaSourceTime = false;
int gTryvohaHttpStatus              = 0;
unsigned long gLastFallbackSuccessAt = 0;
static bool gFallbackLeaseValid = false;
static uint32_t _fallbackGeneration = 0;
uint32_t gFallbackRequests = 0;
uint32_t gFallbackErrors = 0;
int gFallbackHttpStatus = 0;
unsigned long gRegionStateChangedAt[REGIONS_COUNT] = {0};
uint32_t gMqttReconnectAttempts = 0;
uint32_t gMqttReconnectSuccess = 0;
uint32_t gMqttDisconnectEvents = 0;
uint32_t gMqttPayloadErrors = 0;
uint32_t gMqttMessagesReceived = 0;
uint32_t gMqttSubscriptionRefreshes = 0;
uint32_t gMqttSubscriptionRefreshFailures = 0;
uint32_t gMqttStaleReconnects = 0;
uint32_t gWifiRecoveryAttempts = 0;
uint32_t gInternetStateChanges = 0;
unsigned long gLastMqttMessageAt = 0;

// PubSubClient's timeout applies to each byte, not to a whole packet. Bound
// total packet processing too, so a stalled/slow broker cannot monopolize loop().
class MqttWiFiClient : public WiFiClient {
public:
    void beginOperation() { _startedAt = millis(); _bounded = true; _packetHeader = -1; }
    void endOperation() { _bounded = false; }
    // PubSubClient 2.8.0 reads at most one packet per loop(), byte by byte,
    // and does not pass RETAIN to its synchronous callback. Capture only the
    // first byte; never consume extra bytes or inspect private library buffers.
    using WiFiClient::read;
    int read() override {
        const int value = WiFiClient::read();
        if (_packetHeader < 0) _packetHeader = value;
        return value;
    }
    bool retainedPublish() const {
        return _bounded && (_packetHeader & 0xF1) == 0x31; // PUBLISH + RETAIN, any QoS/DUP
    }
    int available() override {
        if (_bounded && millis() - _startedAt >= 1500UL) {
            WiFiClient::stop();
            return 0;
        }
        const int count = WiFiClient::available();
        if (!count) yield();
        return count;
    }
#if defined(ESP32)
    int connect(IPAddress ip, uint16_t port) override {
        return WiFiClient::connect(ip, port, 1000);
    }
#endif
private:
    unsigned long _startedAt = 0;
    bool _bounded = false;
    int16_t _packetHeader = -1;
};

static MqttWiFiClient _mqttWifi;
static PubSubClient  _mqtt(_mqttWifi);
static unsigned long _mqttLastReconnect = 0;
static int           _mqttReconnectDelay = 2000;
static unsigned long _internetLastCheck = 0;
static unsigned long _transportDownSince = 0;
static unsigned long _transportStableSince = 0;
static constexpr unsigned long INTERNET_CHECK_INTERVAL_MS = 60000UL;
static constexpr unsigned long AUTONOMOUS_HEALTH_INTERVAL_MS = 60000UL;
static constexpr unsigned long MQTT_STALE_RECONNECT_MS = 10UL * 60UL * 1000UL;
static constexpr unsigned long STARTUP_FAST_CHECK_WINDOW_MS = 60000UL;
static constexpr unsigned long STARTUP_INTERNET_CHECK_INTERVAL_MS = 15000UL;
static constexpr unsigned long TRANSPORT_DROP_DEBOUNCE_MS = 5000UL;
static constexpr unsigned long TRANSPORT_STABLE_BEFORE_MQTT_MS = 8000UL;
static constexpr uint16_t MQTT_SOCKET_TIMEOUT_S = 1;
static constexpr unsigned long MQTT_LOOP_GUARD_MS = 10UL;
static constexpr unsigned long MQTT_LOOP_HARD_LIMIT_MS = 2000UL;
static constexpr unsigned int MQTT_MAX_PAYLOAD_BYTES = 1024U;
static constexpr unsigned long MQTT_DNS_REFRESH_MS = 30000UL;
static constexpr uint32_t MQTT_MIN_HEAP_FOR_CONNECT = 12000UL;
static unsigned long _mqttLastFailLogAt = 0;
static int _mqttLastFailState = 0;
static unsigned long _mqttLastLowHeapLogAt = 0;
static unsigned long _mqttLastDnsResolveAt = 0;
static unsigned long _mqttLastDnsLogAt = 0;
static IPAddress _mqttResolvedIp;
static bool _mqttHasResolvedIp = false;
static unsigned long _autonomousLastHealthAt = 0;
static unsigned long _mqttSubscribedAt = 0;
static bool _mqttHasLiveMessage = false; // millis() == 0 is a valid arrival time.
static constexpr char MQTT_SNAPSHOT_PATH[] = "/mqtt_snapshot.json";
static bool _mqttSnapshotLoadedOnce = false;
static bool _mqttSnapshotDirty = false;
static bool _mqttSnapshotSaved = false;
static unsigned long _mqttSnapshotLastAttemptAt = 0;
static bool _mqttSnapshotAttempted = false;
static constexpr unsigned long MQTT_SNAPSHOT_WRITE_INTERVAL_MS = 60000UL;
static constexpr size_t MQTT_SNAPSHOT_DOC_CAPACITY = JSON_OBJECT_SIZE(2) + JSON_ARRAY_SIZE(REGIONS_COUNT) + 32;

// Persistent callback storage is required: DNS can finish after a broker setting
// changes or the network goes down. ESP32 runs these callbacks on the TCP/IP task.
struct MqttDnsQuery {
    char host[MQTT_HOST_MAXLEN] = {0};
    std::atomic<uint8_t> state{0}; // idle, pending, success, failure
    uint32_t address = 0;
};
static MqttDnsQuery _mqttDnsQuery;
static bool _mqttDnsAttempted = false;

static void _mqttDnsFound(const char *, const ip_addr_t *address, void *) {
    _mqttDnsQuery.address = address && IP_IS_V4(address)
        ? ip4_addr_get_u32(ip_2_ip4(address)) : 0;
    _mqttDnsQuery.state.store(_mqttDnsQuery.address ? 2 : 3, std::memory_order_release);
}

static void _mqttStartDnsResolve(void *) {
    ip_addr_t address;
    const err_t result = dns_gethostbyname(_mqttDnsQuery.host, &address, _mqttDnsFound, nullptr);
    if (result == ERR_OK) _mqttDnsFound(nullptr, &address, nullptr);
    else if (result != ERR_INPROGRESS) _mqttDnsFound(nullptr, nullptr, nullptr);
}

static void _mqttResolveHost(unsigned long now) {
    const uint8_t state = _mqttDnsQuery.state.load(std::memory_order_acquire);
    if (state == 1) return;
    if (state >= 2) {
        if (strcmp(_mqttDnsQuery.host, gConfig.mqttHost) == 0) {
            if (state == 2) {
                _mqttResolvedIp = IPAddress(_mqttDnsQuery.address);
                _mqttHasResolvedIp = true;
            } else if (now - _mqttLastDnsLogAt > 10000UL) {
                _mqttLastDnsLogAt = now;
                LOG_WARN(LOG_CAT_MQTT, "DNS resolve failed for '%s'", gConfig.mqttHost);
            }
        }
        _mqttDnsQuery.state.store(0, std::memory_order_release);
    }
    if (_mqttDnsAttempted && now - _mqttLastDnsResolveAt < MQTT_DNS_REFRESH_MS) return;
    _mqttLastDnsResolveAt = now;
    _mqttDnsAttempted = true;
    snprintf(_mqttDnsQuery.host, sizeof(_mqttDnsQuery.host), "%s", gConfig.mqttHost);
    _mqttDnsQuery.state.store(1, std::memory_order_release);
#if defined(ESP32)
    if (tcpip_try_callback(_mqttStartDnsResolve, nullptr) != ERR_OK)
        _mqttDnsQuery.state.store(3, std::memory_order_release);
#else
    _mqttStartDnsResolve(nullptr);
#endif
}
static void _rebuildEffectiveAlerts();

inline const char *mqttPlatformTag()
{
#if defined(ESP8266)
    return "ESP8266";
#elif defined(ESP32) && CONFIG_IDF_TARGET_ESP32C3
    return "ESP32C3";
#else
    return "GENERIC";
#endif
}

inline void mqttBuildClientId(char *out, size_t outSize)
{
    if (!out || outSize == 0)
        return;

    char suffix[7] = {0};
    platformUniqueSuffix(suffix, sizeof(suffix));
    snprintf(out, outSize, "AlarmMini-%s-%s", mqttPlatformTag(), suffix);
    out[outSize - 1] = '\0';
}

static bool _saveMqttSnapshot()
{
    StaticJsonDocument<MQTT_SNAPSHOT_DOC_CAPACITY> doc;
    JsonArray states = doc.createNestedArray("states");
    for (int i = 0; i < REGIONS_COUNT; i++) {
        states.add(gMqttAlerts[i]);
    }
    doc["ts"] = millis();
    if (doc.overflowed()) return false;

    File tmp = LittleFS.open("/mqtt_snapshot.tmp", "w");
    if (!tmp) return false;
    const size_t written = serializeJson(doc, tmp);
    tmp.flush();
    if (written != measureJson(doc) || tmp.getWriteError()) {
        tmp.close();
        LittleFS.remove("/mqtt_snapshot.tmp");
        return false;
    }
    tmp.close();
    // LittleFS replaces the existing name atomically. Never remove the good copy.
    if (!LittleFS.rename("/mqtt_snapshot.tmp", MQTT_SNAPSHOT_PATH)) {
        LittleFS.remove("/mqtt_snapshot.tmp");
        return false;
    }
    return true;
}

static bool _loadMqttSnapshot()
{
    if (!LittleFS.exists(MQTT_SNAPSHOT_PATH)) return false;

    File f = LittleFS.open(MQTT_SNAPSHOT_PATH, "r");
    if (!f) return false;

    StaticJsonDocument<MQTT_SNAPSHOT_DOC_CAPACITY> doc;
    const auto err = deserializeJson(doc, f);
    f.close();
    if (err) return false;

    JsonArrayConst arr = doc["states"].as<JsonArrayConst>();
    if (arr.isNull() || arr.size() != REGIONS_COUNT) return false;
    for (JsonVariantConst value : arr) {
        // Read old boolean snapshots as well as the new numeric state codes.
        if (!value.is<bool>() && !value.is<uint8_t>()) return false;
    }

    bool anyChanged = false;
    for (int i = 0; i < REGIONS_COUNT; i++) {
        const AlertState v = arr[i].is<bool>() ? (arr[i].as<bool>() ? 1 : 0) : arr[i].as<uint8_t>();
        if (gMqttAlerts[i] != v) anyChanged = true;
        gMqttAlerts[i] = v;
    }
    _rebuildEffectiveAlerts();
    // A restored state is not a new transition. Show it at the retained level.
    memset(gRegionStateChangedAt, 0, sizeof(gRegionStateChangedAt));
    gFetchOk = true;
    gMqttDataStale = true;
    gUsingFallbackSnapshot = true;
    _mqttSnapshotSaved = true;
    if (anyChanged) {
        LOG_WARN(LOG_CAT_MQTT, "Applied fallback MQTT snapshot from LittleFS");
    }
    return true;
}

static void _mqttSnapshotTick(unsigned long now) {
    if (!_mqttSnapshotDirty) return;
    if (_mqttSnapshotAttempted && now - _mqttSnapshotLastAttemptAt < MQTT_SNAPSHOT_WRITE_INTERVAL_MS) return;
    _mqttSnapshotAttempted = true;
    _mqttSnapshotLastAttemptAt = now;
    if (_saveMqttSnapshot()) {
        _mqttSnapshotDirty = false;
        _mqttSnapshotSaved = true;
    } else {
        LOG_WARN(LOG_CAT_MQTT, "Could not persist MQTT snapshot; keeping RAM state");
    }
}

static void _formatLogClock(char* buffer, size_t size)
{
    time_t now = time(nullptr);
    struct tm *tinfo = localtime(&now);
    if (tinfo && tinfo->tm_year >= 120)
    {
        snprintf(buffer, size, "%02d:%02d:%02d", tinfo->tm_hour, tinfo->tm_min, tinfo->tm_sec);
        return;
    }

    unsigned long seconds = millis() / 1000UL;
    unsigned long hours = (seconds / 3600UL) % 100UL;
    unsigned long minutes = (seconds / 60UL) % 60UL;
    unsigned long secs = seconds % 60UL;
    snprintf(buffer, size, "uptime %02lu:%02lu:%02lu", hours, minutes, secs);
}

static void _applyEffectiveAlerts(const AlertState* nextStates) {
    unsigned long now = millis();

    gAlertsChanged = false;

    for (int i = 0; i < REGIONS_COUNT; i++) {
        AlertState next = nextStates[i];
        if (next != gAlerts[i]) {
            gAlertsChanged = true;
            // Zero means settled to the renderer. At the exact wrap tick,
            // start one millisecond earlier instead of dropping the transition.
            gRegionStateChangedAt[i] = now ? now : ~0UL;
        }
        gAlerts[i] = next;
    }
}

static void _rebuildEffectiveAlerts() {
    _applyEffectiveAlerts(gMqttAlerts);
}

void _mqttCallback(char* topic, byte* payload, unsigned int length) {
    // A subscription replay has no verifiable age. Keep the previous state
    // and reserve until a live publication, even if its bytes are identical.
    if (_mqttWifi.retainedPublish()) return;

    if (length == 0 || length > MQTT_MAX_PAYLOAD_BYTES) {
        gMqttPayloadErrors++;
        LOG_WARN(LOG_CAT_MQTT, "Payload size %u is out of safe bounds", length);
        return;
    }

    AlertState states[REGIONS_COUNT];
    if (!fallbackContract::parseStates(reinterpret_cast<const char*>(payload), length, states, REGIONS_COUNT, true)) {
        gMqttPayloadErrors++;
        LOG_WARN(LOG_CAT_MQTT, "Invalid payload, expected 25 state codes (0..255)");
        return;
    }
    char eventTime[24];
    _formatLogClock(eventTime, sizeof(eventTime));

    for (int i = 0; i < REGIONS_COUNT; i++) {
        const AlertState v = states[i];
        if (v != gMqttAlerts[i]) {
            _mqttSnapshotDirty = true;
            LOG_INFO(LOG_CAT_MQTT, "Region '%s' -> state %u at %s",
                     REGIONS[i],
                     unsigned(v),
                     eventTime);
        }
        gMqttAlerts[i] = v;
    }

    _rebuildEffectiveAlerts();
    gFetchOk = true;
    gMqttDataStale = false;
    gUsingFallbackSnapshot = false;
    gUsingHttpFallback = false;
    gUsingTryvohaFallback = false;
    // Invalidate requests started before this live map. The socket may drop
    // again before the worker returns, so checking connectivity is not enough.
    ++_fallbackGeneration;
    gMqttMessagesReceived++;
    gLastMqttMessageAt = millis();
    _mqttHasLiveMessage = true;
    _mqttSnapshotDirty = _mqttSnapshotDirty || !_mqttSnapshotSaved;
    LOG_INFO(LOG_CAT_MQTT, "Received %d states%s",
             REGIONS_COUNT, gAlertsChanged ? " (changed)" : "");
}

bool _mqttConnect() {
    if (WiFi.status() != WL_CONNECTED || WiFi.localIP()[0] == 0) return false;
    gMqttReconnectAttempts++;
    if (!strlen(gConfig.mqttHost)) {
        LOG_WARN(LOG_CAT_MQTT, "Broker is not configured");
        return false;
    }

    const uint32_t heapFree = ESP.getFreeHeap();
    if (heapFree < MQTT_MIN_HEAP_FOR_CONNECT) {
        const unsigned long now = millis();
        if ((now - _mqttLastLowHeapLogAt) > 15000UL) {
            _mqttLastLowHeapLogAt = now;
            LOG_WARN(LOG_CAT_MQTT, "Reconnect postponed: low heap (%lu bytes)", (unsigned long)heapFree);
        }
        return false;
    }

    // DNS resolution on unstable links can block long enough to disturb MQTT recovery.
    // Prefer cached/resolved IP and refresh it periodically.
    IPAddress hostIp;
    bool useResolvedIp = false;
    if (hostIp.fromString(gConfig.mqttHost)) {
        useResolvedIp = true;
    } else {
        const unsigned long now = millis();
        _mqttResolveHost(now);
        if (_mqttHasResolvedIp) {
            hostIp = _mqttResolvedIp;
            useResolvedIp = true;
        }
    }

    if (useResolvedIp) {
        _mqtt.setServer(hostIp, gConfig.mqttPort);
    } else {
        return false; // DNS is pending/failed; never fall back to blocking lookup.
    }
    _mqtt.setCallback(_mqttCallback);
    _mqtt.setKeepAlive(60);
    _mqtt.setSocketTimeout(MQTT_SOCKET_TIMEOUT_S);
    _mqttWifi.setTimeout(1000);
    _mqttWifi.stop();
    constexpr uint16_t packetCapacity = MQTT_MAX_PAYLOAD_BYTES + MQTT_TOPIC_MAXLEN + 9;
    if (_mqtt.getBufferSize() != packetCapacity && !_mqtt.setBufferSize(packetCapacity)) return false;

    char clientId[32];
    mqttBuildClientId(clientId, sizeof(clientId));

    _mqttWifi.beginOperation();
    bool ok = strlen(gConfig.mqttUser)
        ? _mqtt.connect(clientId, gConfig.mqttUser, gConfig.mqttPass)
        : _mqtt.connect(clientId);
    _mqttWifi.endOperation();

    if (ok) {
        // A new connection must receive a payload before replacing the reserve.
        gLastMqttMessageAt = 0;
        _mqttHasLiveMessage = false;
        gMqttDataStale = true;
        // Subscribe once per connection. Periodic SUBSCRIBE requests replay
        // the broker's retained map even when the publisher has gone silent.
        const char* t = strlen(gConfig.mqttTopic) ? gConfig.mqttTopic : DEFAULT_MQTT_TOPIC;
        if (!_mqtt.subscribe(t, 1)) {
            gMqttSubscriptionRefreshFailures++;
            LOG_WARN(LOG_CAT_MQTT, "Subscribe failed for topic: '%s'", t);
            _mqtt.disconnect();
            _mqttWifi.stop();
            gMqttConnected = false;
            return false;
        }
        _mqttSubscribedAt = millis();
        gMqttConnected = true;
        gMqttReconnectSuccess++;
        _mqttReconnectDelay = 2000;
        _transportDownSince = 0;
        LOG_INFO(LOG_CAT_MQTT, "Connected, topic: '%s'", t);
    } else {
        gMqttConnected = false;
        _mqttReconnectDelay = min(_mqttReconnectDelay * 2, 60000);
        const int state = _mqtt.state();
        const unsigned long now = millis();
        if (_mqttLastFailState != state || (now - _mqttLastFailLogAt) > 10000UL) {
            _mqttLastFailState = state;
            _mqttLastFailLogAt = now;
            LOG_WARN(LOG_CAT_MQTT, "Connect error rc=%d, next retry in %ds",
                     state, _mqttReconnectDelay / 1000);
        }
    }

    return ok;
}

static void _mqttConnectionLost() {
    gMqttDataStale = gFetchOk;
    if (gMqttConnected) {
        gMqttConnected = false;
        gMqttDisconnectEvents++;
        LOG_WARN(LOG_CAT_MQTT, "Connection lost, keeping last alert state");
    }
}

static void _mqttStaleWatchdogTick(unsigned long now) {
    if (!_mqtt.connected()) {
        _mqttConnectionLost();
        return;
    }

    // Each subscription gets its own full recovery interval, including when
    // the broker never delivers a first live packet. This is not fresh data.
    const unsigned long age = now - (_mqttHasLiveMessage ? gLastMqttMessageAt : _mqttSubscribedAt);
    gMqttDataStale = !_mqttHasLiveMessage || age >= fallbackContract::FRESH_MS;
    if (age <= MQTT_STALE_RECONNECT_MS) {
        return;
    }

    gMqttStaleReconnects++;
    LOG_WARN(LOG_CAT_MQTT, "No live MQTT payload for %lus, forcing reconnect",
             (unsigned long)(age / 1000UL));
    _mqtt.disconnect();
    _mqttWifi.stop();
    gMqttConnected = false;
    _mqttLastReconnect = 0;
    _mqttReconnectDelay = 2000;
}

bool _checkInternetConnection() {
    if (WiFi.status() != WL_CONNECTED) return false;
    IPAddress ip = WiFi.localIP();
    return ip[0] != 0;
}

void alertsLoadSnapshotOnce() {
    if (!_mqttSnapshotLoadedOnce) {
        _mqttSnapshotLoadedOnce = true;
        _loadMqttSnapshot();
    }
}

void alertsFetch() {
    alertsLoadSnapshotOnce();
    gInternetConnected = _checkInternetConnection();
}

void alertsReloadClientConfig() {
    if (_mqtt.connected()) {
        _mqtt.disconnect();
        _mqttWifi.stop();
    }
    gMqttConnected = false;
    _mqttLastReconnect = 0;
    _mqttReconnectDelay = 2000;
    _transportStableSince = 0;
    _mqttHasResolvedIp = false;
    _mqttDnsAttempted = false;
    _mqttLastDnsResolveAt = 0;
}

void alertsHandle() {
    unsigned long now = millis();

    alertsLoadSnapshotOnce();
    _mqttSnapshotTick(now);

    const unsigned long internetInterval = now < STARTUP_FAST_CHECK_WINDOW_MS
        ? STARTUP_INTERNET_CHECK_INTERVAL_MS
        : INTERNET_CHECK_INTERVAL_MS;
    if (WiFi.status() == WL_CONNECTED && now - _internetLastCheck > internetInterval) {
        _internetLastCheck = now;
        bool prevInternet = gInternetConnected;
        gInternetConnected = _checkInternetConnection();
        if (prevInternet != gInternetConnected) {
            gInternetStateChanges++;
            LOG_INFO(LOG_CAT_INTERNET, "Internet %s", gInternetConnected ? "online" : "offline");
        }
    } else if (WiFi.status() != WL_CONNECTED) {
        if (gInternetConnected) {
            gInternetStateChanges++;
        }
        gInternetConnected = false;
        _internetLastCheck = 0;
    }

    // Never keep stale MQTT sockets when transport is down.
    if (WiFi.status() != WL_CONNECTED || !gInternetConnected) {
        if (_transportDownSince == 0) {
            _transportDownSince = now;
            _transportStableSince = 0;
            yield();
            return;
        }
        if (now - _transportDownSince < TRANSPORT_DROP_DEBOUNCE_MS) {
            _transportStableSince = 0;
            yield();
            return;
        }
        if (_mqtt.connected()) {
            _mqtt.disconnect();
            _mqttWifi.stop();
        }
        if (gMqttConnected) {
            gMqttConnected = false;
            gMqttDisconnectEvents++;
            LOG_WARN(LOG_CAT_MQTT, "Paused: waiting for WiFi/Internet recovery");
        }
        gMqttDataStale = gFetchOk;
        yield();
        return;
    }
    _transportDownSince = 0;
    if (_transportStableSince == 0) {
        _transportStableSince = now;
    }

    if (_mqtt.connected()) {
        gMqttConnected = true;
        const unsigned long loopStartedAt = millis();
        _mqttWifi.beginOperation();
        _mqtt.loop();
        _mqttWifi.endOperation();
        // The callback may have timestamped a live message during loop().
        now = millis();
        const unsigned long loopElapsed = now - loopStartedAt;
        if (loopElapsed > MQTT_LOOP_GUARD_MS) {
            LOG_WARN(LOG_CAT_MQTT, "MQTT loop took %lums", loopElapsed);
        }
        if (loopElapsed > MQTT_LOOP_HARD_LIMIT_MS) {
            LOG_WARN(LOG_CAT_MQTT, "MQTT loop hard limit exceeded, forcing reconnect");
            _mqtt.disconnect();
            _mqttWifi.stop();
            gMqttConnected = false;
            _mqttLastReconnect = now;
        }
        _mqttStaleWatchdogTick(now);
        yield();
        return;
    }

    _mqttConnectionLost();
    if (!strlen(gConfig.mqttHost))
    {
        yield();
        return;
    }
    if (now - _transportStableSince < TRANSPORT_STABLE_BEFORE_MQTT_MS)
    {
        yield();
        return;
    }
    if (now - _mqttLastReconnect < (unsigned long)_mqttReconnectDelay)
    {
        yield();
        return;
    }

    _mqttLastReconnect = now;
    LOG_INFO(LOG_CAT_MQTT, "Reconnecting...");
    _mqttConnect();
    yield();
}

void alertsAutonomousHealthTick()
{
    const unsigned long now = millis();
    if ((now - _autonomousLastHealthAt) < AUTONOMOUS_HEALTH_INTERVAL_MS)
        return;
    _autonomousLastHealthAt = now;

    const wl_status_t wifiStatus = WiFi.status();
    const bool wifiOk = (wifiStatus == WL_CONNECTED);
    const bool internetOk = _checkInternetConnection();
    const bool mqttOk = _mqtt.connected();

    bool internetChanged = (gInternetConnected != internetOk);
    gInternetConnected = internetOk;

    if (internetChanged) {
        gInternetStateChanges++;
    }
    if (gMqttConnected != mqttOk) {
        if (gMqttConnected && !mqttOk) gMqttDisconnectEvents++;
        gMqttConnected = mqttOk;
    }

    LOG_INFO(LOG_CAT_INTERNET,
             "Autonomous health: wifi=%d internet=%d mqtt=%d heap=%lu",
             (int)wifiOk, (int)internetOk, (int)mqttOk, (unsigned long)ESP.getFreeHeap());

    if (!wifiOk || !internetOk) {
        return;
    }

    // alertsHandle owns reconnect timing; a health/LED tick must not initiate a
    // second blocking connection attempt in the same loop iteration.
}

bool alertsMqttFresh(unsigned long now) {
    return gMqttConnected && !gUsingHttpFallback && _mqttHasLiveMessage &&
        now - gLastMqttMessageAt < fallbackContract::FRESH_MS && !gUsingFallbackSnapshot;
}

bool alertsDataFresh() {
    const unsigned long now = millis();
    return alertsMqttFresh(now) || (gUsingHttpFallback && gFallbackLeaseValid &&
        (fallbackContract::HTTPS_SUPPORTED && gUsingTryvohaFallback
             ? tryvoha::fresh(gTryvohaUpdatedAt, time(nullptr), gTryvohaSourceTime)
             : fallbackContract::enabled(gConfig.fallbackUrl)) &&
        now - gLastFallbackSuccessAt < fallbackContract::FRESH_MS);
}

const char *alertsDataSource() {
    if (gUsingFallbackSnapshot) return "saved";
    if (fallbackContract::HTTPS_SUPPORTED && gUsingTryvohaFallback) return "tryvoha";
    if (gUsingHttpFallback) return "http";
    return _mqttHasLiveMessage ? "mqtt" : "none";
}

void alertsFallbackTick() {
    static char configuredUrl[fallbackContract::URL_CAPACITY] = {};
    static char configuredToken[fallbackContract::TOKEN_CAPACITY] = {};
    static unsigned long lastAttemptAt = 0, lastTryvohaAttemptAt = 0;
    static bool attempted = false, tryvohaAttempted = false, tryvohaFailed = false;
    const unsigned long now = millis();
    // Latch expiry even offline: a full timer cycle must never revive a map.
    if (now - gLastFallbackSuccessAt >= fallbackContract::FRESH_MS) gFallbackLeaseValid = false;
    if (strcmp(configuredUrl, gConfig.fallbackUrl) != 0 || strcmp(configuredToken, gConfig.fallbackToken) != 0) {
        snprintf(configuredUrl, sizeof(configuredUrl), "%s", gConfig.fallbackUrl);
        snprintf(configuredToken, sizeof(configuredToken), "%s", gConfig.fallbackToken);
        ++_fallbackGeneration;
        if (!gUsingTryvohaFallback) gFallbackLeaseValid = false;
        attempted = false;
    }
    FallbackHttpResult response;
    if (fallbackHttpTakeResult(response) && response.generation == _fallbackGeneration &&
        ((fallbackContract::enabled(configuredUrl) && strcmp(response.url, configuredUrl) == 0) ||
         (fallbackContract::HTTPS_SUPPORTED && strcmp(response.url, tryvoha::URL) == 0))) {
        const bool isTryvoha = fallbackContract::HTTPS_SUPPORTED && strcmp(response.url, tryvoha::URL) == 0;
        // A valid response can expire while queued for the main loop.
        if (isTryvoha && response.status == 200 &&
            !tryvoha::fresh(response.updatedAt, time(nullptr), response.sourceTime)) response.status = -1007;
        if (isTryvoha) gTryvohaHttpStatus = response.status;
        else gFallbackHttpStatus = response.status;
        AlertState states[REGIONS_COUNT];
        bool valid = false;
        if (response.status == 200) {
            if (isTryvoha) {
                memcpy(states, response.tryvohaStates, sizeof(response.tryvohaStates));
                states[24] = gMqttAlerts[24]; // No Crimea data: retain its last known state.
                valid = true;
            } else valid = fallbackContract::parseStates(response.body, states, REGIONS_COUNT);
        }
        if (isTryvoha) tryvohaFailed = !valid;
        if (valid) {
            // A delayed HTTP response must never overwrite a recovered MQTT stream.
            if (!alertsMqttFresh(now)) {
                for (int i = 0; i < REGIONS_COUNT; ++i) {
                    if (gMqttAlerts[i] != states[i]) _mqttSnapshotDirty = true;
                    gMqttAlerts[i] = states[i];
                }
                _rebuildEffectiveAlerts();
                gFetchOk = true;
                gUsingFallbackSnapshot = false;
                gUsingHttpFallback = true;
                gUsingTryvohaFallback = isTryvoha;
                if (isTryvoha) {
                    gTryvohaUpdatedAt = response.updatedAt;
                    gTryvohaSourceTime = response.sourceTime;
                }
                gLastFallbackSuccessAt = now;
                gFallbackLeaseValid = true;
                _mqttSnapshotDirty = _mqttSnapshotDirty || !_mqttSnapshotSaved;
                // Render this map before another due GET can block the ESP8266.
                return;
            }
        } else {
            ++gFallbackErrors;
            LOG_WARN(LOG_CAT_INTERNET, "%s rejected, HTTP=%d; retaining state", isTryvoha ? "Tryvoha" : "Reserve", response.status);
        }
    }
    if (WiFi.status() != WL_CONNECTED || alertsMqttFresh(now) || fallbackHttpBusy()) return;
    // Probe the higher-priority source even while the custom URL is healthy.
    if (fallbackContract::HTTPS_SUPPORTED &&
        (!tryvohaAttempted || now - lastTryvohaAttemptAt >= fallbackContract::POLL_MS)) {
        tryvohaAttempted = true;
        lastTryvohaAttemptAt = now;
        if (fallbackHttpStart(tryvoha::URL, "", _fallbackGeneration)) ++gFallbackRequests;
        else { ++gFallbackErrors; tryvohaFailed = true; }
        return;
    }
    if ((!fallbackContract::HTTPS_SUPPORTED || tryvohaFailed) && fallbackContract::enabled(configuredUrl) &&
        (!attempted || now - lastAttemptAt >= fallbackContract::POLL_MS)) {
        attempted = true;
        lastAttemptAt = now;
        if (fallbackHttpStart(configuredUrl, configuredToken, _fallbackGeneration)) ++gFallbackRequests;
        else ++gFallbackErrors;
    }
}
