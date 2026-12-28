#include "localvqe.h"

#include "daf_frontend.h"
#include "native_engine.h"
#include <cstring>
#include <memory>

struct localvqe {
    native_engine mask;
    daf_frontend filter;
    float mic[512] = {}, call[512] = {}, sum[512] = {}, out[512] = {};
};

localvqe* localvqe_open(const char* path) {
    auto s = std::make_unique<localvqe>();
    localvqe_model model;
    if (!load_model(path, model, false) || !daf_init_npy(s->filter, model) || !ne_init(s->mask, model)) return nullptr;
    return s.release();
}

void localvqe_close(localvqe* s) { delete s; }

void localvqe_process(localvqe* s, const float* mic, const float* call, int count, float* out) {
    constexpr int hop = 256, bytes = hop * sizeof(float);
    for (int t = 0; t + hop <= count; t += hop) {
        std::memmove(s->mic, s->mic + hop, bytes);
        std::memmove(s->call, s->call + hop, bytes);
        daf_process(s->filter, mic + t, call + t, hop, s->mic + hop, s->call + hop);
        ne_process_frame(s->mask, s->mic, s->call, s->out);
        for (int i = 0; i < 2 * hop; i++) s->sum[i] += s->out[i];
        std::memcpy(out + t, s->sum, bytes);
        std::memmove(s->sum, s->sum + hop, bytes);
        std::memset(s->sum + hop, 0, bytes);
    }
}
