#pragma once
#include <stddef.h>
#include <stdint.h>
#include <string.h>

namespace fallbackContract {
constexpr size_t URL_CAPACITY = 256;
constexpr size_t TOKEN_CAPACITY = 512;
constexpr size_t BODY_CAPACITY = 256;
constexpr uint32_t POLL_MS = 30000;
constexpr uint32_t FRESH_MS = 90000;
#if defined(ESP8266)
constexpr bool HTTPS_SUPPORTED = false;
#else
constexpr bool HTTPS_SUPPORTED = true;
#endif

// Storage accepts both schemes for backup compatibility. Never downgrade a
// saved HTTPS address or send its credentials through a plain TCP client.
inline bool enabled(const char *url) {
    return url && *url && (HTTPS_SUPPORTED || strncmp(url, "http://", 7) == 0);
}

inline bool validToken(const char *token) {
    if (!token) return true;
    if (strlen(token) >= TOKEN_CAPACITY) return false;
    for (const unsigned char *p = (const unsigned char *)token; *p; ++p)
        if (*p < 33 || *p > 126) return false;
    return true;
}

inline bool validUrl(const char *url) {
    if (!url || !*url) return true; // Empty disables only the custom reserve.
    if (strlen(url) >= URL_CAPACITY) return false;
    const char *host = nullptr;
    if (strncmp(url, "https://", 8) == 0) host = url + 8;
    else if (strncmp(url, "http://", 7) == 0) host = url + 7;
    else return false;
    if (!*host || *host == '/' || *host == '?' || *host == ':') return false;
    const char *end = host;
    while (*end && *end != '/' && *end != '?') ++end;
    const char *port = nullptr;
    for (const char *p = host; p < end; ++p) {
        if (*p == ':') { port = p + 1; break; }
        if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') ||
              (*p >= '0' && *p <= '9') || *p == '-' || *p == '.')) return false;
    }
    if (port) {
        if (port == end) return false;
        unsigned value = 0;
        for (const char *p = port; p < end; ++p) {
            if (*p < '0' || *p > '9') return false;
            value = value * 10 + unsigned(*p - '0');
            if (value > 65535) return false;
        }
        if (!value) return false;
    }
    bool authority = true;
    for (const unsigned char *p = (const unsigned char *)host; *p; ++p) {
        if (*p <= 32 || *p >= 127 || *p == '#' || *p == '\\') return false;
        if (*p == '/' || *p == '?') authority = false;
        if (authority && *p == '@') return false;
    }
    return true;
}

inline void skipSpace(const char *&p, const char *end) {
    while (p != end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) ++p;
}

// MQTT payloads are length-delimited, not C strings. Require exactly one
// complete array and allow legacy booleans only for the broker.
inline bool parseStates(const char *text, size_t length, uint8_t *states, size_t count, bool allowBooleans) {
    if (!text || !states || count > 32) return false;
    uint8_t parsed[32] = {};
    const char *p = text;
    const char *end = text + length;
    skipSpace(p, end);
    if (p == end || *p++ != '[') return false;
    for (size_t i = 0; i < count; ++i) {
        skipSpace(p, end);
        if (allowBooleans && end - p >= 4 && !memcmp(p, "true", 4)) {
            parsed[i] = 1;
            p += 4;
        } else if (allowBooleans && end - p >= 5 && !memcmp(p, "false", 5)) {
            parsed[i] = 0;
            p += 5;
        } else {
            if (p == end || *p < '0' || *p > '9') return false;
            unsigned value = unsigned(*p++ - '0');
            if (value == 0 && p != end && *p >= '0' && *p <= '9') return false;
            while (p != end && *p >= '0' && *p <= '9') {
                value = value * 10 + unsigned(*p++ - '0');
                if (value > 255) return false;
            }
            parsed[i] = uint8_t(value);
        }
        skipSpace(p, end);
        if (p == end || *p++ != (i + 1 == count ? ']' : ',')) return false;
    }
    skipSpace(p, end);
    if (p != end) return false;
    memcpy(states, parsed, count * sizeof(uint8_t));
    return true;
}

inline bool parseStates(const char *text, uint8_t *states, size_t count) {
    return text && parseStates(text, strlen(text), states, count, false);
}
}
