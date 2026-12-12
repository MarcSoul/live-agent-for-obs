#pragma once
#include <obs.h>
static inline bool live_spanish(void)
{
    const char *locale = obs_get_locale();
    return locale && (locale[0] == 'e' || locale[0] == 'E') &&
           (locale[1] == 's' || locale[1] == 'S') &&
           (!locale[2] || locale[2] == '-' || locale[2] == '_');
}
