/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef INTEGRAL_GB_RUNTIME_FIXED_HOST_TERMINAL_H
#define INTEGRAL_GB_RUNTIME_FIXED_HOST_TERMINAL_H
#include "../runtimes/gb/src/server/gb_link_engine.h"
#include "../runtimes/gb/src/server/secure_memory.h"

/* Preserve the deployed v2 digest, including its historical 22-byte tag. */
static inline void gb_runtime_fixed_host_terminal_digest(
    const IntegralGBRuntimeLinkSnapshot *snapshot, uint8_t digest[32])
{
    IntegralGBRuntimeContentSha256 hash;
    uint8_t frame[8];
    for (unsigned i = 0; i < 8; i++) frame[7-i] = (uint8_t)(snapshot->logical_frame >> (i*8));
    integral_gb_runtime_content_sha256_init(&hash);
    integral_gb_runtime_content_sha256_update(&hash, "gb-runtime-fixed-host-terminal-v1", 22u);
    integral_gb_runtime_content_sha256_update(&hash, frame, sizeof(frame));
    integral_gb_runtime_content_sha256_update(&hash, snapshot->pair_sha256, 32u);
    integral_gb_runtime_content_sha256_update(&hash, snapshot->battery_a_sha256, 32u);
    integral_gb_runtime_content_sha256_update(&hash, snapshot->battery_b_sha256, 32u);
    integral_gb_runtime_content_sha256_finish(&hash, digest);
    integral_gb_runtime_secure_zero(&hash, sizeof(hash));
}
#endif
