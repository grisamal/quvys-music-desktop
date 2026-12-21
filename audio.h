#pragma once
#include <QByteArray>
#include <memory>
class Audio {
    struct Impl;
    std::unique_ptr<Impl> d;

  public:
    Audio();
    ~Audio();
    bool load(QByteArray data, bool fade);
    void stop();
    void pause(bool paused);
    bool paused();
    bool ended();
    int position();
    int duration();
    void seek(int ms);
    void gain(float volume, float bass, float middle, float high);
    float level();
};
