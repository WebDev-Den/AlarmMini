#include <cassert>
#include <cstdlib>
#include "storage_test_platform.h"
#include <ArduinoJson.h>
#include "storage_under_test.cpp"

void loggerWritef(uint8_t, uint16_t, const char*, ...) {}
void loggerSetMask(uint16_t) {}
void resetTraceSetStage(const char*, bool) {}
void alertsReloadClientConfig() {}
void startupRequestWifiConnect() {}
static int restarts = 0;
void scheduleRestart(unsigned long ms) { assert(ms == 700); ++restarts; }
namespace uartcfg {
void sendDeviceInfo() {}
void sendDiagnostics() {}
void sendFactoryTest() {}
}
struct Serial : Print {
    std::string input, output;
    size_t offset = 0;
    int available() { return int(input.size() - offset); }
    int read() { return uint8_t(input[offset++]); }
    using Print::write;
    size_t write(uint8_t value) override { output += char(value); return 1; }
    void println(const char *s = "") { output += s; output += '\n'; }
} console;
struct HostString : std::string {
    using std::string::string;
    void trim() { erase(0, find_first_not_of(" \t")); erase(find_last_not_of(" \t") + 1); }
    void replace(const char *from, const char *to) { std::replace(begin(), end(), *from, *to); }
    operator const char*() const { return c_str(); }
};
#if defined(ESP32)
using wifi_power_t = int;
struct { bool setTxPower(int) { return true; } } radio;
#define WiFi radio
#endif

static std::map<void*, size_t> live;
static size_t allocations = 0;
static bool failRx = false;
static bool failJson = false;
static int jsonLive = 0, peakJsonLive = 0;
struct JsonAllocator {
    void *allocate(size_t n) {
        if (failJson) return nullptr;
        peakJsonLive = std::max(peakJsonLive, ++jsonLive);
        return std::malloc(n);
    }
    void deallocate(void *ptr) { --jsonLive; std::free(ptr); }
};
using TestDocument = ArduinoJson::BasicJsonDocument<JsonAllocator>;
static void *rxMalloc(size_t n) {
    assert(n == 6145 || n == 2049);
    ++allocations;
    if (failRx) return nullptr;
    auto *p = static_cast<uint8_t*>(std::malloc(n + 1));
    assert(p);
    std::memset(p, 0xA5, n + 1);
    live[p] = n;
    return p;
}
static void rxFree(void *ptr) {
    if (!ptr) return;
    const auto n = live.at(ptr);
    auto *p = static_cast<uint8_t*>(ptr);
    assert(p[n] == 0xA5);
    assert(std::all_of(p, p + n, [](uint8_t c) { return c == 0; }));
    live.erase(ptr);
    std::free(ptr);
}
#define malloc rxMalloc
#define free rxFree
#define DynamicJsonDocument TestDocument
#define String HostString
#define F(s) s
#define CONSOLE_PORT console
#include "uart_under_test.h"
#undef DynamicJsonDocument
#undef String
#undef malloc
#undef free

static std::string feed(const std::string &bytes) {
    console.input = bytes;
    console.offset = 0;
    console.output.clear();
    do { uartcfg::handle(); } while (console.available());
    return console.output;
}
static void expect(const std::string &line, const std::string &cmd, const std::string &error = "") {
    const auto status = error.empty() ? "ACK" : "NACK";
    const auto reason = error.empty() ? "" : ",\"reason\":\"" + error + "\"";
    const auto actual = feed(line + "\r\n");
    const auto expected = std::string("{\"status\":\"") + status + "\",\"cmd\":\"" + cmd + "\"" + reason + "}\n";
    if (actual != expected) std::fprintf(stderr, "Expected %sGot %s", expected.c_str(), actual.c_str());
    assert(actual == expected);
}
static void idle() {
    assert(jsonLive == 0 && live.empty() && !uartcfg::gState.receivingConfig && !uartcfg::gState.payloadLen);
}
static void checkLines() {
    expect("cmd=set_begin", "set_begin");
    const auto count = allocations;
    for (int i = 0; i < 10; ++i)
        expect("AMCFG SET DATA " + std::string(256, '0'), "set_data");
    assert(allocations == count);
    const std::string large = "data=" + std::string(1000, 'A');
    assert(feed(large).empty());
    assert(live.size() == 2 && allocations == count + 1);
    assert(std::any_of(live.begin(), live.end(), [](const auto &item) { return item.second == 2049; }));
    expect("", "set_data");
    assert(live.size() == 1 && live.begin()->second == 6145);
    failRx = true;
    expect(large + "cmd=set_begin", "line", "line_alloc_failed");
    idle();
    failRx = false;
    expect("cmd=set_end", "set_end", "not_receiving");
    std::string line = "{\"cmd\":\"ping\"}";
    line.resize(2048, ' ');
    expect(line, "ping");
    idle();
    for (const auto &bad : {line + "x", large + '\0' + "cmd=set_begin"}) {
        expect("cmd=set_begin", "set_begin");
        expect(bad, "line", "line_overflow");
        idle();
    }
    fakeMillis = 0xFFFFFF00U;
    expect("cmd=set_begin", "set_begin");
    assert(feed(large).empty());
    fakeMillis += 8001;
    assert(feed("").find("line_timeout") != std::string::npos);
    idle();
    expect("cmd=set_begin", "set_begin");
    fakeMillis += 7900;
    assert(feed(large).empty());
    fakeMillis += 7101;
    assert(feed("cmd=set_begin\n") == "{\"status\":\"NACK\",\"cmd\":\"set\",\"reason\":\"session_timeout\"}\n");
    idle();
    expect("cmd=set_begin", "set_begin");
    assert(feed(large).empty());
    uartcfg::init();
    idle();
}
static std::string configJson() {
    DynamicJsonDocument doc(CONFIG_JSON_CAPACITY);
    storagePopulateJson(doc);
    assert(!doc.overflowed());
    std::string result;
    serializeJson(doc, result);
    return result;
}
enum class Protocol { Legacy, KeyValue, Json };
static void sendChunks(const std::string &text, Protocol mode) {
    const char *hex = "0123456789abcdef";
    for (size_t pos = 0; pos < text.size(); pos += 128) {
        std::string encoded;
        for (uint8_t c : text.substr(pos, 128)) {
            encoded += hex[c >> 4];
            encoded += hex[c & 15];
        }
        if (mode == Protocol::KeyValue) expect("data=" + encoded, "set_data");
        else if (mode == Protocol::Legacy) expect("AMCFG SET DATA " + encoded, "set_data");
        else expect("{\"cmd\":\"set_data\",\"data\":\"" + encoded + "\"}", "set_data");
    }
}
static void checkTransfer() {
    sanitizeConfig();
    const auto defaults = configJson();
    std::string direct = "set:config ";
    direct.resize(2048 - defaults.size(), ' ');
    assert(feed(direct + defaults + "\n") == "{\"status\":\"ACK\",\"cmd\":\"set:config\"}\n"
        "{\"event\":\"config\",\"config\":" + defaults + "}\n");
    idle();
    std::strcpy(gConfig.wifiSsid, "test-\xD0\xA3\"\\");
    std::strcpy(gConfig.fallbackUrl, (std::string("https://reserve.example/") + std::string(220, 'x')).c_str());
    for (auto *host : {gConfig.ntpServer1, gConfig.ntpServer2, gConfig.ntpServer3})
        std::memset(host, 'n', NTP_SERVER_MAXLEN - 1);
    std::memset(gConfig.mqttHost, 'h', sizeof(gConfig.mqttHost) - 1);
    std::memset(gConfig.mqttTopic, 't', sizeof(gConfig.mqttTopic) - 1);
    std::memset(gConfig.fallbackToken, 'x', sizeof(gConfig.fallbackToken) - 1);
    gConfig.stateColorCount = MAX_CUSTOM_STATES;
    for (uint8_t i = 0; i < MAX_CUSTOM_STATES; ++i)
        gConfig.stateColors[i] = {uint8_t(240 + i), {255,i,100,255}, {128,128,i,224}};
    sanitizeConfig();
    const auto expected = configJson();
    std::printf("Compact config: %zu bytes, padded to 6144\n", expected.size());
    std::fflush(stdout);
    assert(expected.size() > 2048 && expected.size() < 6144);
    const std::string full = std::string(6144 - expected.size(), ' ') + expected;
    for (auto mode : {Protocol::Legacy, Protocol::KeyValue, Protocol::Json}) {
        applyDefaults();
        const int before = restarts;
        peakJsonLive = 0;
        const auto count = allocations;
        expect(mode == Protocol::Legacy ? "AMCFG SET BEGIN" : mode == Protocol::KeyValue ? "cmd=set_begin" : "{\"cmd\":\"set_begin\"}", "set_begin");
        sendChunks(full, mode);
        assert(uartcfg::gState.payloadLen == 6144);
        expect(mode == Protocol::Legacy ? "AMCFG SET END" : mode == Protocol::KeyValue ? "cmd=set_end" : "{\"cmd\":\"set_end\"}", "set_end");
        assert(allocations == count + 1);
        idle();
        assert(restarts == before + 1 && configJson() == expected);
        assert(storageInit() && configJson() == expected);
        assert(peakJsonLive == 1);
    }
    const auto saved = files;
    const int before = restarts;
    expect("cmd=set_begin", "set_begin");
    sendChunks(full, Protocol::Legacy);
    expect("data=00", "set_data", "hex_invalid_or_overflow");
    idle();
    expect("cmd=set_begin", "set_begin");
    sendChunks(expected, Protocol::KeyValue);
    faults.failOpenWrite = true;
    expect("cmd=set_end", "set_end", "save_failed");
    faults.failOpenWrite = false;
    idle();
    assert(restarts == before && files == saved);
}
static void checkAbort() {
    const int before = restarts;
    const auto saved = files;
    for (const char *bad : {"data=1", "data=10ZZ"}) {
        expect("cmd=set_begin", "set_begin");
        expect(bad, "set_data", "hex_invalid_or_overflow");
        idle();
    }
    expect("cmd=set_begin", "set_begin");
    expect("cmd=set_end", "set_end", "empty_payload");
    idle();
    expect("cmd=set_begin", "set_begin");
    expect("data=7b", "set_data");
    expect("cmd=set_end", "set_end", "json_invalid");
    idle();
    expect("cmd=set_begin", "set_begin");
    expect("data=7b7d", "set_data");
    failJson = true;
    expect("cmd=set_end", "set_end", "cfg_alloc_failed");
    idle();
    expect("cmd=set_begin", "set_begin");
    expect("{\"cmd\":\"set_end\"}", "json", "cfg_alloc_failed");
    failJson = false;
    idle();
    expect("cmd=set_begin", "set_begin");
    expect("{", "json", "parse_error");
    idle();
    expect("cmd=set_begin", "set_begin");
    expect("AMCFG BAD", "AMCFG", "unknown_legacy_cmd");
    idle();
    expect("cmd=set_begin", "set_begin");
    expect("data=7b", "set_data");
    expect("cmd=set_begin", "set_begin");
    expect("cmd=set_end", "set_end", "empty_payload");
    idle();
    assert(restarts == before && files == saved);
}
int main() {
    static_assert(sizeof(void*) == 4, "Run with MCU-sized JSON slots");
    assert(storageInit());
    uartcfg::init();
    std::printf("UART RxState: %zu bytes\n", sizeof(uartcfg::gState));
    std::fflush(stdout);
    assert(sizeof(uartcfg::gState) <= 384);
    expect("cmd=ping", "ping");
    assert(!allocations);
    failRx = true;
    expect("cmd=set_begin", "set_begin", "cfg_alloc_failed");
    idle();
    failRx = false;
    expect("AMCFG SET BEGIN", "set_begin");
    assert(live.size() == 1 && live.begin()->second == 6145);
    expect("data=7B", "set_data");
    expect("cmd=cancel", "cancel");
    idle();
    expect("cmd=set_begin", "set_begin");
    expect("data=", "set_data", "missing_data");
    idle();
    expect("cmd=set_begin", "set_begin");
    uartcfg::init();
    idle();
    checkLines();
    checkTransfer();
    checkAbort();
    std::puts("PASS UART RX: 6144-byte legacy/key-value/JSON save + reload, bounded lines, OOM, timeouts, errors, wipe");
}
