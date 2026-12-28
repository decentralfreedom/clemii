# LocalVQE v1.4-AEC

Takes the sound of the call out of the microphone, from
[localai-org/LocalVQE](https://github.com/localai-org/LocalVQE) at
`cf5bac96b3b1b49d6b0ca2ca2d75534785fc038c`, Apache-2.0 (`LICENSE`).

- `daf_frontend.*`: the adaptive filter. `native_engine.*`: the mask for what is
  left. Both changed as their headers say. `localvqe_model.h` is unchanged.
- `gguf.cpp`, `fft.h`, `common.h`, `localvqe.cpp` and `include/` are clemii's.
- The model is upstream's file `localvqe-v1.4-aec-200K-f32.gguf`, SHA-256
  `b6e43138588a83bfe903ab5e143b4020b91c1e1629f5a575ac5855ff0003c731`.

Upstream runs this model through ggml. `EchoTests` holds this small engine to the
output of that version.
