#pragma once

#include <obs.h>
#include <media-io/audio-resampler.h>
#include <QByteArray>
#include <QDataStream>
#include <QFile>
#include <QMutex>
#include <QMutexLocker>
#include <algorithm>
#include <cstdint>

class VoiceCapture {
public:
	~VoiceCapture() { stop(); }

	bool start(const QByteArray &uuid)
	{
		source = obs_get_source_by_uuid(uuid.constData());
		obs_audio_info audio{};
		if (!source || !(obs_source_get_output_flags(source) & OBS_SOURCE_AUDIO) || !obs_get_audio_info(&audio)) {
			stop();
			return false;
		}
		const resample_info input{audio.samples_per_sec, AUDIO_FORMAT_FLOAT_PLANAR, audio.speakers};
		const resample_info output{sampleRate, AUDIO_FORMAT_16BIT, SPEAKERS_MONO};
		resampler = audio_resampler_create(&output, &input);
		if (!resampler) {
			stop();
			return false;
		}
		pcm.clear();
		pcm.reserve(maxFrames * int(sizeof(int16_t)));
		audibleFrames = 0;
		obs_source_add_audio_capture_callback(source, capture, this);
		return true;
	}

	bool active() const { return resampler != nullptr; }

	void stop()
	{
		if (source && resampler)
			obs_source_remove_audio_capture_callback(source, capture, this);
		if (resampler)
			audio_resampler_destroy(resampler);
		if (source)
			obs_source_release(source);
		source = nullptr;
		resampler = nullptr;
	}

	bool hasSpeech() const
	{
		return pcm.size() >= sampleRate / 4 * int(sizeof(int16_t)) && audibleFrames >= sampleRate / 10;
	}

	bool writeWave(const QString &path) const
	{
		QFile file(path);
		if (!file.open(QIODevice::WriteOnly))
			return false;
		QDataStream stream(&file);
		stream.setByteOrder(QDataStream::LittleEndian);
		stream.writeRawData("RIFF", 4);
		stream << quint32(36 + pcm.size());
		stream.writeRawData("WAVEfmt ", 8);
		stream << quint32(16) << quint16(1) << quint16(1) << quint32(sampleRate)
		       << quint32(sampleRate * sizeof(int16_t)) << quint16(sizeof(int16_t)) << quint16(16);
		stream.writeRawData("data", 4);
		stream << quint32(pcm.size());
		stream.writeRawData(pcm.constData(), pcm.size());
		return stream.status() == QDataStream::Ok && file.flush();
	}

private:
	static constexpr int sampleRate = 16000;
	static constexpr int maxFrames = 20 * sampleRate;
	obs_source_t *source = nullptr;
	audio_resampler_t *resampler = nullptr;
	QMutex mutex;
	QByteArray pcm;
	int audibleFrames = 0;

	static void capture(void *data, obs_source_t *, const audio_data *audio, bool)
	{
		auto &self = *static_cast<VoiceCapture *>(data);
		QMutexLocker lock(&self.mutex);
		const auto remaining = maxFrames - int(self.pcm.size() / sizeof(int16_t));
		if (remaining <= 0 || !audio->data[0])
			return;
		const uint8_t *input[MAX_AV_PLANES]{};
		std::copy_n(audio->data, MAX_AV_PLANES, input);
		uint8_t *output[MAX_AV_PLANES]{};
		uint32_t frames = 0;
		uint64_t offset = 0;
		if (!audio_resampler_resample(self.resampler, output, &frames, &offset, input, audio->frames) || !frames || !output[0])
			return;
		const int count = std::min(int(frames), remaining);
		const auto *samples = reinterpret_cast<const int16_t *>(output[0]);
		int64_t energy = 0;
		for (int i = 0; i < count; ++i)
			energy += int64_t(samples[i]) * samples[i];
		if (energy > int64_t(count) * 104 * 104)
			self.audibleFrames += count;
		self.pcm.append(reinterpret_cast<const char *>(samples), count * int(sizeof(int16_t)));
	}
};
