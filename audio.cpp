#include "audio.h"
#define MA_NO_ENCODING
#define MA_NO_WAV
#define MA_NO_FLAC
#define MA_NO_RESOURCE_MANAGER
#define MA_NO_NODE_GRAPH
#define MA_NO_ENGINE
#define MA_NO_GENERATION
#define MA_NO_VORBIS
#define MA_NO_STDIO
#define MINIAUDIO_IMPLEMENTATION
#include "vendor/miniaudio.h"
#include <algorithm>
#include <cmath>
#include <mutex>
struct Stream {
    QByteArray bytes;
    ma_decoder dec{};
    bool ok = false;
    ma_uint64 length = 0, pos = 0;
    explicit Stream(QByteArray buffer) : bytes(std::move(buffer)) {
        auto cfg = ma_decoder_config_init(ma_format_f32, 2, 44100);
        ok = ma_decoder_init_memory(bytes.constData(), bytes.size(), &cfg, &dec) == MA_SUCCESS;
        if (ok)
            ma_decoder_get_length_in_pcm_frames(&dec, &length);
    }
    ~Stream() {
        if (ok)
            ma_decoder_uninit(&dec);
    }
    unsigned read(float *out, unsigned n) {
        ma_uint64 frames = 0;
        ma_decoder_read_pcm_frames(&dec, out, n, &frames);
        pos += frames;
        return unsigned(frames);
    }
};
struct Audio::Impl {
    std::mutex guard;
    ma_device device{};
    std::unique_ptr<Stream> now, old;
    bool ready = false, hold = true, done = false;
    float volume = .65f, bass = 1, mid = 1, high = 1, peak = 0, lo[2]{}, hi[2]{};
    int left = 0;
    static constexpr int fade = 44100 * 2;
    ~Impl() {
        if (ready)
            ma_device_uninit(&device);
    }
    static void render(ma_device *dev, void *output, const void *, ma_uint32 frames) {
        auto &s = *static_cast<Impl *>(dev->pUserData);
        auto dst = static_cast<float *>(output);
        std::fill_n(dst, 2 * frames, 0.f);
        std::lock_guard<std::mutex> lock(s.guard);
        if (!s.now || s.hold || s.done)
            return;
        float prior[2048]{};
        float peak = 0;
        while (frames) {
            unsigned n = std::min<unsigned>(frames, 1024);
            unsigned got = s.now->read(dst, n);
            unsigned back = s.left && s.old ? s.old->read(prior, n) : 0;
            for (unsigned i = 0; i < got; i++) {
                float k = i < back ? float(s.left) / fade : 0;
                if (s.left)
                    --s.left;
                for (int c = 0; c < 2; c++) {
                    int j = i * 2 + c;
                    float v = dst[j] * (1 - k) + prior[j] * k;
                    s.lo[c] += .024f * (v - s.lo[c]);
                    s.hi[c] += .43f * (v - s.hi[c]);
                    v = (s.lo[c] * s.bass + (s.hi[c] - s.lo[c]) * s.mid + (v - s.hi[c]) * s.high) * s.volume;
                    dst[j] = std::clamp(v, -1.f, 1.f);
                    peak = std::max(peak, std::abs(v));
                }
            }
            if (got < n) {
                s.done = true;
                break;
            }
            dst += n * 2;
            frames -= n;
        }
        s.peak = std::max(s.peak * .88f, peak);
    }
};
Audio::Audio() : d(new Impl) {}
Audio::~Audio() = default;
bool Audio::load(QByteArray bytes, bool fade) {
    auto stream = std::make_unique<Stream>(std::move(bytes));
    if (!stream->ok || !stream->length)
        return false;
    if (!d->ready) {
        auto cfg = ma_device_config_init(ma_device_type_playback);
        cfg.playback.format = ma_format_f32;
        cfg.playback.channels = 2;
        cfg.sampleRate = 44100;
        cfg.dataCallback = Impl::render;
        cfg.pUserData = d.get();
        if (ma_device_init(nullptr, &cfg, &d->device) != MA_SUCCESS)
            return false;
        d->ready = true;
    }
    {
        std::lock_guard<std::mutex> lock(d->guard);
        d->old = fade && !d->done && !d->hold ? std::move(d->now) : nullptr;
        d->left = d->old ? Impl::fade : 0;
        d->now = std::move(stream);
        d->hold = d->done = false;
    }
    return ma_device_is_started(&d->device) || ma_device_start(&d->device) == MA_SUCCESS;
}
void Audio::stop() {
    if (d->ready)
        ma_device_stop(&d->device);
    std::lock_guard<std::mutex> lock(d->guard);
    d->now.reset();
    d->old.reset();
    d->hold = true;
    d->done = false;
    d->peak = 0;
}
void Audio::pause(bool p) {
    {
        std::lock_guard<std::mutex> lock(d->guard);
        d->hold = p;
    }
    if (d->ready) {
        if (p)
            ma_device_stop(&d->device);
        else
            ma_device_start(&d->device);
    }
}
#define LOCK_AUDIO std::lock_guard<std::mutex> lock(d->guard)
bool Audio::paused() {
    LOCK_AUDIO;
    return d->hold;
}
bool Audio::ended() {
    LOCK_AUDIO;
    return d->done;
}
int Audio::position() {
    LOCK_AUDIO;
    return d->now ? int(d->now->pos * 10 / 441) : 0;
}
int Audio::duration() {
    LOCK_AUDIO;
    return d->now ? int(d->now->length * 10 / 441) : 0;
}
void Audio::seek(int ms) {
    LOCK_AUDIO;
    if (d->now) {
        auto p = ma_uint64(ms) * 441 / 10;
        if (ma_decoder_seek_to_pcm_frame(&d->now->dec, p) == MA_SUCCESS) {
            d->now->pos = p;
            d->done = false;
            d->left = 0;
        }
    }
}
void Audio::gain(float v, float b, float m, float h) {
    LOCK_AUDIO;
    d->volume = v;
    d->bass = b;
    d->mid = m;
    d->high = h;
}
float Audio::level() {
    LOCK_AUDIO;
    return d->hold ? 0 : d->peak;
}
