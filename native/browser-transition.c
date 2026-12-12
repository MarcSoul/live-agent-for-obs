// SPDX-License-Identifier: GPL-2.0-or-later
#include <obs-module.h>
#include <obs-frontend-api.h>
#include "vendor/obs-websocket-api.h"
#include <stdatomic.h>
#include "live-locale.h"
#include <sys/stat.h>
#include <util/platform.h>
#ifdef _WIN32
#include <windows.h>
#include <shellapi.h>
#else
#include <stdlib.h>
#include <time.h>
#endif

#define KIND "live_agent_browser_transition"
#define URL_PREFIX "http://127.0.0.1:47831/graphic?g=id."

#ifndef __APPLE__
OBS_DECLARE_MODULE()
OBS_MODULE_AUTHOR("MarcSoul")
MODULE_EXPORT const char *obs_module_name(void) { return "Live Agent · Browser Transition"; }
#endif

struct transition {
	obs_source_t *owner;
	obs_source_t *browser;
	atomic_int duration;
	atomic_int cut;
};

static const char *transition_name(void *data)
{
	UNUSED_PARAMETER(data);
	return "Live Agent · Browser";
}

static bool valid_url(const char *url)
{
	if (strncmp(url, URL_PREFIX, sizeof(URL_PREFIX) - 1) != 0)
		return false;
	const char *id = url + sizeof(URL_PREFIX) - 1;
	return strlen(id) == 64 && strspn(id, "0123456789abcdef") == 64;
}

static char *asset_path(const char *url)
{
	if (!valid_url(url))
		return NULL;
	#ifdef _WIN32
	wchar_t folder[32768];
	DWORD len = GetEnvironmentVariableW(L"LOCALAPPDATA", folder, OBS_COUNTOF(folder));
	if (!len || len >= OBS_COUNTOF(folder))
		return NULL;
	char *base = NULL;
	if (!os_wcs_to_utf8_ptr(folder, len, &base))
		return NULL;
	#else
	const char *home = getenv("HOME");
	if (!home || !*home)
		return NULL;
	char *base = bstrdup(home);
#endif
	const char *id = url + sizeof(URL_PREFIX) - 1;
	const size_t max = strlen(base) + sizeof("/LiveAgent/browser-transitions/") + 64 + sizeof(".html");
	char *path = bmalloc(max);
	snprintf(path, max, "%s/LiveAgent/browser-transitions/%s.html", base, id);
	bfree(base);
	return path;
}

static void browser_size(obs_data_t *config)
{
	struct obs_video_info video;
	if (obs_get_video_info(&video)) {
		obs_data_set_int(config, "width", video.base_width);
		obs_data_set_int(config, "height", video.base_height);
	}
}

static void update(void *data, obs_data_t *settings)
{
	struct transition *tr = data;
	long long duration = obs_data_get_int(settings, "duration_ms");
	long long cut = obs_data_get_int(settings, "cut_percent");
	if (duration < 350 || duration > 10000)
		duration = 1200;
	if (cut < 10 || cut > 90)
		cut = 50;
	atomic_store(&tr->duration, (int)duration);
	atomic_store(&tr->cut, (int)cut);
	obs_transition_enable_fixed(tr->owner, true, (uint32_t)duration);

	if (!tr->browser)
		return;
	char *path = asset_path(obs_data_get_string(settings, "graphic_url"));
	const bool local = path && os_file_exists(path);
	obs_data_t *config = obs_data_create();
	obs_data_set_string(config, "url", "about:blank");
	obs_data_set_string(config, "local_file", local ? path : "");
	obs_data_set_bool(config, "shutdown", false);
	obs_data_set_bool(config, "restart_when_active", false);
	obs_data_set_bool(config, "is_local_file", local);
	bfree(path);
	obs_data_set_bool(config, "reroute_audio", true);
	obs_data_set_int(config, "webpage_control_level", 0);
	browser_size(config);
	obs_source_update(tr->browser, config);
	obs_data_release(config);
}

static void *create(obs_data_t *settings, obs_source_t *source)
{
	struct transition *tr = bzalloc(sizeof *tr);
	tr->owner = source;
	atomic_init(&tr->duration, 1200);
	atomic_init(&tr->cut, 50);

	// Initial URL is blank until the full restricted configuration is applied.
	obs_data_t *config = obs_data_create();
	obs_data_set_string(config, "url", "about:blank");
	obs_data_set_int(config, "webpage_control_level", 0);
	tr->browser = obs_source_create_private("browser_source", "Live Agent transition web layer", config);
	obs_data_release(config);
	update(tr, settings);

	if (tr->browser) {
		obs_source_set_muted(tr->browser, true);
		obs_source_inc_showing(tr->browser);
	}
	return tr;
}

static void destroy(void *data)
{
	struct transition *tr = data;
	if (tr->browser) {
		obs_source_dec_showing(tr->browser);
		obs_source_release(tr->browser);
	}
	bfree(tr);
}

static void defaults(obs_data_t *settings)
{
	obs_data_set_default_int(settings, "duration_ms", 1200);
	obs_data_set_default_int(settings, "cut_percent", 50);
}

static obs_properties_t *properties(void *data)
{
	UNUSED_PARAMETER(data);
	obs_properties_t *props = obs_properties_create();
	obs_properties_add_text(props, "help", live_spanish() ? "Genera el diseño desde el chat de Live Agent." : "Generate the design in Live Agent chat.", OBS_TEXT_INFO);
	obs_properties_add_int(props, "duration_ms", live_spanish() ? "Duración (ms)" : "Duration (ms)", 350, 10000, 10);
	obs_properties_add_int_slider(props, "cut_percent", live_spanish() ? "Punto de corte (%)" : "Cut point (%)", 10, 90, 1);
	return props;
}

static void browser_event(struct transition *tr, const char *name, const char *json)
{
	if (!tr->browser)
		return;
	calldata_t cd = {0};
	calldata_set_string(&cd, "eventName", name);
	calldata_set_string(&cd, "jsonString", json);
	proc_handler_call(obs_source_get_proc_handler(tr->browser), "javascript_event", &cd);
	calldata_free(&cd);
}

static void start(void *data)
{
	struct transition *tr = data;
	#ifdef _WIN32
	FILETIME ft;
	GetSystemTimePreciseAsFileTime(&ft);
	ULARGE_INTEGER value = {.LowPart = ft.dwLowDateTime, .HighPart = ft.dwHighDateTime};
	const int64_t epoch_ms = (int64_t)(value.QuadPart / 10000ULL - 11644473600000ULL);
#else
	struct timespec now;
	clock_gettime(CLOCK_REALTIME, &now);
	const int64_t epoch_ms = (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
#endif

	obs_data_t *event = obs_data_create();
	obs_data_set_int(event, "startedAt", epoch_ms);
	obs_data_set_int(event, "duration", atomic_load(&tr->duration));
	obs_data_set_double(event, "cut", atomic_load(&tr->cut) / 100.0);
	browser_event(tr, "liveAgentTransitionStart", obs_data_get_json(event));
	obs_data_release(event);
}

static void stop(void *data)
{
	browser_event(data, "liveAgentTransitionStop", "{}");
}

static void tick(void *data, float seconds)
{
	UNUSED_PARAMETER(seconds);
	struct transition *tr = data;
	struct obs_video_info video;
	if (!tr->browser || !obs_get_video_info(&video))
		return;

	obs_data_t *settings = obs_source_get_settings(tr->browser);
	if (obs_data_get_int(settings, "width") != video.base_width ||
	    obs_data_get_int(settings, "height") != video.base_height) {
		obs_data_t *size = obs_data_create();
		obs_data_set_int(size, "width", video.base_width);
		obs_data_set_int(size, "height", video.base_height);
		obs_source_update(tr->browser, size);
		obs_data_release(size);
	}
	obs_data_release(settings);
}

static void render(void *data, gs_effect_t *effect)
{
	UNUSED_PARAMETER(effect);
	struct transition *tr = data;
	const float time = obs_transition_get_time(tr->owner);
	const float cut = atomic_load(&tr->cut) / 100.0f;

	if (!obs_transition_video_render_direct(tr->owner, time < cut ? OBS_TRANSITION_SOURCE_A : OBS_TRANSITION_SOURCE_B) ||
	    time < 0.0f || time >= 1.0f || !tr->browser)
		return;

	const uint32_t width = obs_source_get_width(tr->browser);
	const uint32_t height = obs_source_get_height(tr->browser);
	if (!width || !height)
		return;
	const bool linear = gs_set_linear_srgb(true);
	gs_matrix_push();
	gs_matrix_scale3f((float)obs_source_get_width(tr->owner) / width,
			  (float)obs_source_get_height(tr->owner) / height, 1.0f);
	obs_source_video_render(tr->browser);
	gs_matrix_pop();
	gs_set_linear_srgb(linear);
}

static float audio_a(void *data, float t)
{
	UNUSED_PARAMETER(data);
	return 1.0f - t;
}

static float audio_b(void *data, float t)
{
	UNUSED_PARAMETER(data);
	return t;
}

static bool audio(void *data, uint64_t *ts, struct obs_source_audio_mix *mix, uint32_t mixers,
		  size_t channels, size_t rate)
{
	struct transition *tr = data;
	return obs_transition_audio_render(tr->owner, ts, mix, mixers, channels, rate, audio_a, audio_b);
}

static enum gs_color_space color_space(void *data, size_t count, const enum gs_color_space *preferred)
{
	UNUSED_PARAMETER(count);
	UNUSED_PARAMETER(preferred);
	struct transition *tr = data;
	return obs_transition_video_get_color_space(tr->owner);
}

static struct obs_source_info info = {
	.id = KIND,
	.type = OBS_SOURCE_TYPE_TRANSITION,
	.get_name = transition_name,
	.create = create,
	.destroy = destroy,
	.update = update,
	.get_defaults = defaults,
	.get_properties = properties,
	.transition_start = start,
	.transition_stop = stop,
	.video_tick = tick,
	.video_render = render,
	.audio_render = audio,
	.video_get_color_space = color_space,
};

struct request {
	obs_data_t *input;
	obs_data_t *output;
	bool write;
};

static void transact(void *data)
{
	struct request *req = data;
	struct obs_frontend_source_list list = {0};
	obs_frontend_get_transitions(&list);
	if (!req->write) {
		obs_data_array_t *slots = obs_data_array_create();
		for (size_t i = 0; i < list.sources.num; i++) {
			obs_source_t *source = list.sources.array[i];
			if (strcmp(obs_source_get_id(source), KIND) != 0)
				continue;
			obs_data_t *settings = obs_source_get_settings(source);
			obs_data_t *slot = obs_data_create();
			obs_data_set_string(slot, "name", obs_source_get_name(source));
			obs_data_set_string(slot, "url", obs_data_get_string(settings, "graphic_url"));
			obs_data_set_int(slot, "durationMs", obs_data_get_int(settings, "duration_ms"));
			obs_data_set_int(slot, "cutPercent", obs_data_get_int(settings, "cut_percent"));
			obs_data_array_push_back(slots, slot);
			obs_data_release(slot);
			obs_data_release(settings);
		}
		obs_data_set_array(req->output, "slots", slots);
		obs_data_array_release(slots);
	} else {
		const char *name = obs_data_get_string(req->input, "name");
		const char *url = obs_data_get_string(req->input, "url");
		long long duration = obs_data_get_int(req->input, "durationMs");
		long long cut = obs_data_get_int(req->input, "cutPercent");
		char *collection = obs_frontend_get_current_scene_collection();
		obs_source_t *target = NULL;
		size_t matches = 0;
		const char *error = NULL;
		for (size_t i = 0; i < list.sources.num; i++) {
			obs_source_t *entry = list.sources.array[i];
			if (strcmp(obs_source_get_id(entry), KIND) == 0 && strcmp(obs_source_get_name(entry), name) == 0) {
				target = entry;
				matches++;
			}
		}

		if (!collection || strcmp(collection, obs_data_get_string(req->input, "collection")) != 0)
			error = "La colección de escenas ha cambiado.";
		else if (matches != 1)
			error = "Selecciona un nombre único de transición Live Agent.";
		else if (!valid_url(url) || duration < 350 || duration > 10000 || cut < 10 || cut > 90)
			error = "Configuración de transición inválida.";
		else if (obs_transition_get_time(target) < 1.0f)
			error = "La transición está en curso. Espera a que termine.";
		char *path = error ? NULL : asset_path(url);
		if (!error && (!path || !os_file_exists(path)))
			error = "No se encontró el grafismo local de la transición.";
		bfree(path);
		if (!error) {
			obs_data_t *settings = obs_data_create();
			obs_data_set_string(settings, "graphic_url", url);
			obs_data_set_int(settings, "duration_ms", duration);
			obs_data_set_int(settings, "cut_percent", cut);
			obs_source_update(target, settings);
			obs_data_release(settings);
			obs_frontend_save();
		}
		if (error)
			obs_data_set_string(req->output, "error", error);
		else
			obs_data_set_bool(req->output, "ok", true);
		bfree(collection);
	}
	obs_frontend_source_list_free(&list);
}

static void vendor_request(obs_data_t *input, obs_data_t *output, void *operation)
{
	struct request req = {input, output, operation != NULL};
	obs_queue_task(OBS_TASK_UI, transact, &req, true);
}

#ifdef __APPLE__
#define obs_module_load live_agent_register_transition
#define obs_module_post_load live_agent_register_vendor
#endif

bool obs_module_load(void)
{
	obs_register_source(&info);
	return true;
}

void obs_module_post_load(void)
{
	obs_websocket_vendor vendor = obs_websocket_register_vendor("marcsoul-live-agent");
	if (vendor) {
		obs_websocket_vendor_register_request(vendor, "ListBrowserTransitions", vendor_request, NULL);
		obs_websocket_vendor_register_request(vendor, "SetBrowserTransition", vendor_request, &info);
	}
}
