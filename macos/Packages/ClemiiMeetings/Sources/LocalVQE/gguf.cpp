// Reads a LocalVQE v1.4-AEC model file (GGUF version 3, 32-bit floats only) without ggml.
#include "localvqe_model.h"
#include <cstring>
#include <fstream>
#include <iterator>

namespace {
struct Reader {
    const std::vector<char>& d; size_t at = 0; bool ok = true;
    template <class T> T get() { T v{}; if (at + sizeof(T) > d.size()) { ok = false; return v; } std::memcpy(&v, &d[at], sizeof(T)); at += sizeof(T); return v; }
    std::string text() { const uint64_t n = get<uint64_t>(); if (!ok || n > d.size() - at) { ok = false; return ""; } std::string s(&d[at], n); at += n; return s; }
};
}

bool load_model(const char* path, localvqe_model& m, bool) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    const std::vector<char> d((std::istreambuf_iterator<char>(f)), {});
    Reader r{d};
    if (r.get<uint32_t>() != 0x46554747 || r.get<uint32_t>() != 3) return false;
    const uint64_t tensors = r.get<uint64_t>(), keys = r.get<uint64_t>();
    std::map<std::string, double> num;
    for (uint64_t i = 0; i < keys && r.ok; i++) {
        const std::string k = r.text();
        switch (r.get<uint32_t>()) {
            case 4: num[k] = r.get<uint32_t>(); break;
            case 5: num[k] = r.get<int32_t>(); break;
            case 6: num[k] = r.get<float>(); break;
            case 7: num[k] = r.get<uint8_t>(); break;
            case 8: r.text(); break;
            default: return false;
        }
    }
    struct Info { std::string name; uint64_t count, offset; };
    std::vector<Info> infos;
    for (uint64_t i = 0; i < tensors && r.ok; i++) {
        Info t{r.text(), 1, 0};
        const uint32_t dims = r.get<uint32_t>();
        if (dims > 4) return false;
        for (uint32_t j = 0; j < dims; j++) t.count *= r.get<uint64_t>();
        if (r.get<uint32_t>() != 0) return false;
        t.offset = r.get<uint64_t>();
        infos.push_back(t);
    }
    if (!r.ok) return false;
    const size_t base = (r.at + 31) / 32 * 32;
    for (const auto& t : infos) {
        const size_t from = base + t.offset, size = t.count * 4;
        if (t.count > d.size() || from + size > d.size()) return false;
        auto& a = m.tensors[t.name].data;
        a.resize(t.count);
        std::memcpy(a.data(), &d[from], size);
    }
    auto& h = m.hparams;
    auto n = [&](const char* k) { return (int)num[std::string("localvqe.") + k]; };
    h.n_fft = n("n_fft"); h.hop_length = n("hop_length"); h.n_freq_bins = n("n_freq_bins"); h.sample_rate = n("sample_rate");
    h.dmax = n("dmax"); h.align_hidden = n("align_hidden"); h.power_law_c = (float)num["localvqe.power_law_c"]; h.version = n("version");
    h.kernel_size_h = n("kernel_size_h"); h.kernel_size_w = n("kernel_size_w"); h.bottleneck_hidden = n("bottleneck_hidden");
    for (int i = 0; i < n("mic_channels.count"); i++) h.mic_channels.push_back(n(("mic_channels." + std::to_string(i)).c_str()));
    for (int i = 0; i < n("far_channels.count"); i++) h.far_channels.push_back(n(("far_channels." + std::to_string(i)).c_str()));
    return h.n_fft == 512 && h.hop_length == 256 && h.n_freq_bins == 256 && h.mic_channels.size() == 6 && h.far_channels.size() == 3;
}
