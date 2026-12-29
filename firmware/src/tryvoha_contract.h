#pragma once
#include <ArduinoJson.h>
#include <stdint.h>
#include <string.h>
#include <time.h>

namespace tryvoha {
constexpr char URL[] = "https://tryvoha.online/api/v1/alerts";
constexpr size_t MAX_BODY = 65536;
constexpr unsigned MAX_AGE_SECONDS = 180;

// API slugs verified against /api/v1/regions; order is the firmware's 24 oblasts.
constexpr const char *SLUGS[] = {
    "vinnicka-oblast", "volinska-oblast", "dnipropetrovska", "donecka-oblast",
    "zitomirska-oblast", "zakarpatska-oblast", "zaporizka-oblast", "ivano-frankivska-oblast",
    "kyivska", "kirovogradska-oblast", "luganska-oblast", "lvivska", "mikolayivska-oblast",
    "odeska", "poltavska-oblast", "rivnenska-oblast", "sumska-oblast", "ternopilska-oblast",
    "xarkivska-oblast", "xersonska-oblast", "xmelnycka-oblast", "cerkaska-oblast",
    "cernivecka-oblast", "cernigivska-oblast"
};

inline int regionIndex(const char *slug) {
    if (!slug) return -1;
    for (unsigned i = 0; i < 24; ++i) if (strcmp(slug, SLUGS[i]) == 0) return int(i);
    if (strcmp(slug, "kyiv") == 0) return 8;
    if (strcmp(slug, "m-zaporizzia-ta-zaporizka-teritorialna-gromada") == 0) return 6;
    if (strcmp(slug, "m-xarkiv-ta-xarkivska-teritorialna-gromada") == 0) return 18;
    return -1;
}

inline time_t timestamp(const char *s) {
    if (!s || strlen(s) < 20) return 0;
    for (int i = 0; i < 19; ++i) {
        const char separator = i == 4 || i == 7 ? '-' : i == 10 ? 'T' : i == 13 || i == 16 ? ':' : 0;
        if (separator ? s[i] != separator : s[i] < '0' || s[i] > '9') return 0;
    }
    const char *tail = s + 19;
    if (*tail == '.') {
        ++tail;
        if (*tail < '0' || *tail > '9') return 0;
        while (*tail >= '0' && *tail <= '9') ++tail;
    }
    if (strcmp(tail, "Z") != 0) return 0;
    auto pair = [s](int i) { return (s[i] - '0') * 10 + s[i + 1] - '0'; };
    const int year = pair(0) * 100 + pair(2), month = pair(5), day = pair(8);
    const int hour = pair(11), minute = pair(14), second = pair(17);
    if (year < 2020 || year > 2037 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return 0;
    const unsigned monthDays[] = {31,28,31,30,31,30,31,31,30,31,30,31};
    const bool leap = year % 4 == 0;
    if (day < 1 || unsigned(day) > monthDays[month - 1] + (month == 2 && leap ? 1U : 0U)) return 0;
    uint32_t days = 0;
    for (int y = 1970; y < year; ++y) days += y % 4 == 0 ? 366 : 365;
    for (int m = 1; m < month; ++m) days += monthDays[m - 1] + (m == 2 && leap ? 1 : 0);
    return time_t((days + day - 1) * 86400UL + hour * 3600UL + minute * 60UL + second);
}

// https://tryvoha.online/api: stale after >90 s without a successful source
// poll. The legacy payload had only updated_at; keep its 180 s limit.
constexpr unsigned MAX_SOURCE_AGE_SECONDS = 90;
inline bool fresh(time_t updated, time_t now, bool sourceTime = false) {
    const unsigned limit = sourceTime ? MAX_SOURCE_AGE_SECONDS : MAX_AGE_SECONDS;
    return updated > 0 && now >= 1700000000 && difftime(now, updated) <= limit && difftime(updated, now) <= 30;
}

inline time_t jsonTimestamp(JsonVariantConst value) {
    const JsonString text = value.as<JsonString>();
    // A JSON string can contain an escaped NUL after an otherwise valid stamp.
    return text && text.size() == strlen(text.c_str()) ? timestamp(text.c_str()) : 0;
}

// Keep only one alert object in RAM; the complete response can exceed 30 KB.
// HTTPClient decodes chunk framing before sending bytes to this parser.
class Parser {
    char envelope[256] = {}, item[1024] = {};
    size_t bytes = 0;
    uint16_t envelopeSize = 0, itemSize = 0;
    char lastToken = 0;
    bool leadingZero = false;
    uint8_t nulDigitsLeft = 0;
    // All bounded by the object buffers or the 300-entry limit.
    uint16_t entries = 0, depth = 0, envelopeFields = 0, itemFields = 0;
    bool quoted = false, escaped = false, inArray = false, sawArray = false;
    bool needItem = false, afterItem = false, closed = false, failed = false;
    uint8_t levels[24] = {}, wholeLevels[24] = {};

    static bool space(char c) { return c == ' ' || c == '\r' || c == '\n' || c == '\t'; }
    void track(char c) {
        if (quoted && static_cast<unsigned char>(c) < 0x20) failed = true;
        // Reject \u0000 before ArduinoJson turns a key or slug into a
        // truncated C string. An escaped backslash does not start a codepoint.
        if (escaped) {
            escaped = false;
            if (c == 'u') nulDigitsLeft = 4;
            return;
        }
        if (nulDigitsLeft) {
            if (c != '0') nulDigitsLeft = 0;
            else if (--nulDigitsLeft == 0) failed = true;
        }
        if (quoted && c == '\\') { escaped = true; return; }
        if (c == '"') quoted = !quoted;
        if (!quoted && !space(c)) {
            // ArduinoJson also accepts bare keys, single quotes and +0/00.
            if (c == '\'' || (c == ':' && lastToken != '"') || (lastToken == ':' && c == '+') ||
                (leadingZero && c >= '0' && c <= '9')) failed = true;
            leadingZero = (lastToken == ':' || lastToken == '-') && c == '0';
            lastToken = c;
            // ArduinoJson merges duplicate keys. Count actual top-level
            // members before decoding, including escaped spellings.
            if (depth == 1 && c == ':') ++(inArray ? itemFields : envelopeFields);
            if (c == '{' || c == '[') ++depth;
            if (c == '}' || c == ']') { if (depth) --depth; else failed = true; }
        }
    }
    bool acceptItem() {
        StaticJsonDocument<768> doc;
        if (deserializeJson(doc, item, itemSize) ||
            !doc.is<JsonObject>() || doc.size() != itemFields) return false;
        const char *slug = doc["slug"], *type = doc["type"], *level = doc["level"];
        if (!slug || !*slug || !type || !level || (strcmp(level, "yellow") && strcmp(level, "red"))) return false;
        const char *region = nullptr;
        if (!strcmp(type, "state")) region = slug;
        else if (!strcmp(type, "district") || !strcmp(type, "community")) region = doc["oblast_slug"];
        else return false;
        const int index = regionIndex(region);
        if (index < 0 || ++entries > 300) return false;
        const uint8_t bit = strcmp(level, "red") == 0 ? 1 : 2;
        levels[index] |= bit;
        // City aliases share an oblast LED, but never imply whole-oblast coverage.
        if (!strcmp(type, "state") && !strcmp(slug, SLUGS[index])) wholeLevels[index] |= bit;
        return true;
    }
public:
    bool write(char c) {
        if (failed || !c || ++bytes > MAX_BODY) return failed = true, false;
        if (inArray) {
            if (!itemSize) {
                if (space(c)) return true;
                if (c == ']' && !needItem) {
                    inArray = false;
                    depth = 1;
                    // The envelope retains an empty array for ordinary JSON validation.
                } else if (c == ',' && afterItem) {
                    afterItem = false; needItem = true; return true;
                } else if (c == '{' && !afterItem) {
                    item[itemSize++] = c; depth = 1; needItem = false; return true;
                } else return failed = true, false;
            } else {
                if (itemSize >= sizeof(item) - 1) return failed = true, false;
                item[itemSize++] = c;
                track(c);
                if (!depth) {
                    if (!acceptItem()) return failed = true, false;
                    itemSize = 0; itemFields = 0; afterItem = true;
                }
                return !failed;
            }
        } else {
            if (closed) return space(c) ? true : (failed = true, false);
            if (!quoted && c == '[') {
                if (depth != 1 || sawArray) return failed = true, false;
                sawArray = inArray = true;
                depth = 0;
            } else {
                track(c);
                if (!quoted && c == '}' && !depth) closed = true;
            }
        }
        if (envelopeSize >= sizeof(envelope) - 1) return failed = true, false;
        envelope[envelopeSize++] = c;
        return !failed;
    }

    // Retain sourceTime with updated for later fresh() checks. False marks
    // the legacy format, where polling freshness cannot be verified.
    bool finish(uint8_t *out, time_t now, time_t &updated, bool *sourceTime = nullptr) {
        if (failed || !closed || inArray || !sawArray) return false;
        StaticJsonDocument<384> doc;
        if (deserializeJson(doc, envelope, envelopeSize) ||
            !doc.is<JsonObject>() || doc.size() != envelopeFields ||
            !doc["alerts"].is<JsonArray>() || !doc["active"].is<unsigned>() ||
            doc["active"].as<unsigned>() != entries) return false;
        // Accept legacy responses missing both fields, never a partial pair.
        const bool hasSource = doc.containsKey("source_updated_at");
        if (hasSource != doc.containsKey("stale")) return false;
        if (hasSource && (!doc["stale"].is<bool>() || doc["stale"].as<bool>())) return false;
        // A quiet map may have an old updated_at. Validate its format and
        // clock skew, but use the last successful source poll when available.
        const time_t changed = jsonTimestamp(doc["updated_at"]);
        if (!changed || difftime(changed, now) > 30) return false;
        const time_t parsed = hasSource ? jsonTimestamp(doc["source_updated_at"]) : changed;
        if (!fresh(parsed, now, hasSource)) return false;
        for (unsigned i = 0; i < 24; ++i) { // Crimea is not covered by this API.
            if (levels[i] == 3) out[i] = 3;
            else if (levels[i] == 1) out[i] = (wholeLevels[i] & 1) ? 1 : 4;
            else if (levels[i] == 2) out[i] = (wholeLevels[i] & 2) ? 2 : 5;
            else out[i] = 0;
        }
        updated = parsed;
        if (sourceTime) *sourceTime = hasSource;
        return true;
    }
};
}
