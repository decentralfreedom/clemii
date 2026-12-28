#pragma once
// LocalVQE v1.4-AEC in one stream: 16 kHz, one channel, samples from -1 to 1, in blocks of 256.
// The output comes 256 samples (16 ms) after the input. Not for two threads at once.

#ifdef __cplusplus
extern "C" {
#endif

typedef struct localvqe localvqe;

/// NULL if the model cannot be read.
localvqe* localvqe_open(const char* model);
void localvqe_close(localvqe*);

/// `count` is a multiple of 256.
void localvqe_process(localvqe*, const float* microphone, const float* call, int count, float* out);

#ifdef __cplusplus
}
#endif
