#pragma once
// Real Fourier transforms by Apple's Accelerate, in the scaling the two engines expect:
// forward unscaled with n/2+1 bins, inverse divided by n.
#include <Accelerate/Accelerate.h>
#include <map>
#include <memory>
#include <vector>

class RealFFT {
    vDSP_DFT_Setup there, back;
    std::vector<float> a, b;
    const int n;
public:
    explicit RealFFT(int n) : there(vDSP_DFT_zrop_CreateSetup(nullptr, n, vDSP_DFT_FORWARD)),
        back(vDSP_DFT_zrop_CreateSetup(nullptr, n, vDSP_DFT_INVERSE)), a(n), b(n), n(n) {}
    ~RealFFT() { vDSP_DFT_DestroySetup(there); vDSP_DFT_DestroySetup(back); }
    RealFFT(const RealFFT&) = delete;
    void forward(const float* x, float* re, float* im) {
        const int h = n / 2;
        for (int i = 0; i < h; i++) { a[i] = x[2 * i]; a[h + i] = x[2 * i + 1]; }
        vDSP_DFT_Execute(there, a.data(), a.data() + h, b.data(), b.data() + h);
        re[0] = 0.5f * b[0]; im[0] = 0; re[h] = 0.5f * b[h]; im[h] = 0;
        for (int k = 1; k < h; k++) { re[k] = 0.5f * b[k]; im[k] = 0.5f * b[h + k]; }
    }
    void inverse(const float* re, const float* im, float* x) {
        const int h = n / 2; const float s = 1.0f / (float)n;
        for (int k = 0; k < h; k++) { a[k] = re[k]; a[h + k] = im[k]; }
        a[h] = re[h];
        vDSP_DFT_Execute(back, a.data(), a.data() + h, b.data(), b.data() + h);
        for (int i = 0; i < h; i++) { x[2 * i] = s * b[i]; x[2 * i + 1] = s * b[h + i]; }
    }
    static RealFFT& of(int n) {
        static thread_local std::map<int, std::unique_ptr<RealFFT>> all;
        auto& f = all[n];
        if (!f) f = std::make_unique<RealFFT>(n);
        return *f;
    }
};
