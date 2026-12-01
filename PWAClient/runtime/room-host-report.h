/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef INTEGRAL_PWA_ROOM_HOST_REPORT_H
#define INTEGRAL_PWA_ROOM_HOST_REPORT_H
#include "gb_runtime_fixed_host_runtime.h"
#include "gb_runtime_fixed_host_terminal.h"
#include <stdio.h>

static inline void room_host_rgba(IntegralGBRuntimeSlot *slot, uint8_t *out)
{
    const uint32_t *p = integral_gb_runtime_slot_presented_pixels(slot);
    unsigned count = integral_gb_runtime_slot_screen_width(slot) * integral_gb_runtime_slot_screen_height(slot);
    for (unsigned i=0; i<count; i++) {
        out[i*4]=(uint8_t)(p[i]>>16); out[i*4+1]=(uint8_t)(p[i]>>8);
        out[i*4+2]=(uint8_t)p[i]; out[i*4+3]=255;
    }
}
static inline void room_host_hash_hex(const void *data, size_t size, char out[65])
{
    uint8_t digest[32]; integral_gb_runtime_content_sha256(data,size,digest);
    integral_gb_runtime_content_sha256_hex(digest,out);
}
static inline int room_host_report(IntegralGBRuntimeFixedHostRuntime *runtime,
    IntegralGBRuntimeLinkSnapshot *s, IntegralGBRuntimeContentSha256 audio_hash[2], char *out, size_t capacity)
{
    char hashes[11][65]; uint8_t digest[32], pixels[256*224*4];
    const uint8_t *raw[] = {s->state_a_sha256,s->state_b_sha256,s->battery_a_sha256,s->battery_b_sha256,
        s->pair_sha256,s->input_sha256,s->serial_sha256,s->ir_sha256};
    for(unsigned i=0;i<8;i++) integral_gb_runtime_content_sha256_hex(raw[i],hashes[i]);
    gb_runtime_fixed_host_terminal_digest(s,digest); integral_gb_runtime_content_sha256_hex(digest,hashes[8]);
    for(unsigned i=0;i<2;i++) { IntegralGBRuntimeContentSha256 copy=audio_hash[i];
        integral_gb_runtime_content_sha256_finish(&copy,digest);integral_gb_runtime_content_sha256_hex(digest,hashes[9+i]); }
    IntegralGBRuntimeSlot *slots[]={&runtime->engine.a,&runtime->engine.b};
    char pixel_hashes[2][65]; IntegralGBRuntimeLinkRTCRegisters rtc[2]={{0}};int rtc_present[2];
    for(unsigned i=0;i<2;i++) {room_host_rgba(slots[i],pixels);
        room_host_hash_hex(pixels,(size_t)integral_gb_runtime_slot_screen_width(slots[i])*integral_gb_runtime_slot_screen_height(slots[i])*4,pixel_hashes[i]);
        rtc_present[i]=integral_gb_runtime_link_engine_get_rtc(&runtime->engine,i,&rtc[i])==0;}
    int n=snprintf(out,capacity,
        "{\"frame\":%llu,\"stateSizes\":[%zu,%zu],\"saveSizes\":[%zu,%zu],"
        "\"stateHashes\":[\"%s\",\"%s\"],\"saveHashes\":[\"%s\",\"%s\"],\"pairHash\":\"%s\","
        "\"inputHash\":\"%s\",\"serialHash\":\"%s\",\"irHash\":\"%s\",\"terminalDigest\":\"%s\","
        "\"audioHashes\":[\"%s\",\"%s\"],\"pixelHashes\":[\"%s\",\"%s\"],"
        "\"serialEvents\":%llu,\"irEvents\":%llu,\"models\":[%u,%u],"
        "\"rtc\":[[%d,%u,%u,%u,%u,%d,%d],[%d,%u,%u,%u,%u,%d,%d]]}",
        (unsigned long long)s->logical_frame,s->state_a_size,s->state_b_size,s->battery_a_size,s->battery_b_size,
        hashes[0],hashes[1],hashes[2],hashes[3],hashes[4],hashes[5],hashes[6],hashes[7],hashes[8],hashes[9],hashes[10],
        pixel_hashes[0],pixel_hashes[1],(unsigned long long)s->serial_events,(unsigned long long)s->ir_events,
        GB_get_model(slots[0]->gb),GB_get_model(slots[1]->gb),
        rtc_present[0],rtc[0].seconds,rtc[0].minutes,rtc[0].hours,rtc[0].days,rtc[0].halted,rtc[0].overflowed,
        rtc_present[1],rtc[1].seconds,rtc[1].minutes,rtc[1].hours,rtc[1].days,rtc[1].halted,rtc[1].overflowed);
    integral_gb_runtime_secure_zero(pixels,sizeof(pixels));
    return n>=0 && (size_t)n<capacity ? 0:-1;
}
#endif
