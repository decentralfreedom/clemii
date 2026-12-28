#pragma once

/**
 * The residual mask of LocalVQE v1.4-AEC (Apache-2.0), from upstream's hand-written engine
 * (ggml/native_engine.h at cf5bac96). Changed for clemii: AVX-512 paths, bf16 weights and debug
 * taps removed; Fourier transforms and convolutions run on Accelerate, which uses the matrix unit
 * of Apple's chips.
 *
 * Layouts: per-frame tensors are (C, F) channel-major, each channel's F contiguous. Conv windows
 * are (C, kh, Fp) pre-padded in freq; stride-2 windows are read as [even | odd] halves.
 */

#include "localvqe_model.h"
#include <vector>
#include <cstdint>

struct ne_conv {
    int C_in = 0, C_out = 0, kh = 0, kw = 0, sF = 0;
    int F_in = 0, F_out = 0, Fp = 0;        // Fp = F_in + kw - 1
    std::vector<float> wt;                  // (kw, C_out, C_in*kh)
    std::vector<float> b;                   // (C_out)
    std::vector<float> win;                 // (C_in, kh, Fp); stride2: [ev|od]
};

struct ne_norm { std::vector<float> g, b; };

struct ne_block {                            // encoder or residual-ish block
    ne_norm n1, n2;
    ne_conv c1, c2;
};

struct ne_dec {
    ne_norm skip_n, res_n, dec_n;
    std::vector<float> skip_w, skip_b;       // 1x1: (C_out, C_in)
    ne_conv res, deconv;
};

struct native_engine {
    bool loaded = false;
    int F = 256, dmax = 16, Hal = 16, bn_h = 80;
    float power_c = 0.3f;

    // codec
    std::vector<float> win512;               // sqrt-Hann

    ne_block enc[7];                         // mic1,2 far1,2 mic3,4,5
    ne_dec dec[5];                           // dec5..dec1

    // align
    std::vector<float> pmw, pmb, prw, prb;   // 1x1 H x C
    std::vector<float> sw, sb;               // smooth (1,H,5,3) + (1)
    std::vector<float> K_win;                // (H, dmax, F2)
    std::vector<float> ref_win;              // (C2, dmax, F2)
    std::vector<float> S_win;                // (H, 5, dmax+2)

    // s4d
    std::vector<float> s4d_inw, s4d_inb, s4d_outw, s4d_outb;
    std::vector<float> s4d_ar, s4d_ai, s4d_Br, s4d_Bi, s4d_Cr, s4d_Ci, s4d_D;
    std::vector<float> s4d_hr, s4d_hi;

    // ccm
    std::vector<float> ccm_win;              // (2, 3, F+2) raw spectrum window

    // scratch
    std::vector<float> t0, t1, t2, t3, t4, skipsave[6];
};

bool ne_init(native_engine& ne, const localvqe_model& m);
void ne_reset(native_engine& ne);
/// Drop-in for process_frame_graph: 512-sample PCM windows in, synthesis
/// window out (caller OLAs).
void ne_process_frame(native_engine& ne, const float* mic_win,
                      const float* ref_win, float* out_win);
