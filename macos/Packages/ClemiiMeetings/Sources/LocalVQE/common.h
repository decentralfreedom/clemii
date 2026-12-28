#pragma once
#include <cstdint>
#include <vector>
#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif
/// A named weight of the model, always 32-bit floats.
struct NpyArray { std::vector<float> data; };
