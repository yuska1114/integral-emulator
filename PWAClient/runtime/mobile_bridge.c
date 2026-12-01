/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Reuse GB presentation/battery code, with an isolated Mobile Adapter core. */
#include "gb_bridge.c"
#include "mobile.h"
#include "mobile_adapter_bridge.h"
#include "mobile_route_engine.h"
#include "mobile_session_manifest.h"

static struct {
    struct mobile_adapter *adapter;
    IntegralGBRuntimeMobileRouteEngine *routes;
    IntegralGBRuntimeMobileAdapterBridge bridge;
    IntegralGBRuntimeSerialPeripheralRouter router;
    uint8_t config[MOBILE_CONFIG_SIZE];
    uint64_t elapsed_us, timer_us[MOBILE_MAX_TIMERS];
} mobile_host;
static char mobile_error[256], mobile_report[1024];
static void host_log(void *u,const char *s) {(void)u;(void)s;}
static void serial_disable(void *u) {(void)u;}
static void serial_enable(void *u,bool mode32) {(void)u;if(mode32)snprintf(mobile_error,sizeof(mobile_error),"32-bit Mobile serial is unsupported");}
static bool config_read(void *u,void *out,uintptr_t offset,size_t size) {(void)u;if(offset>MOBILE_CONFIG_SIZE||size>MOBILE_CONFIG_SIZE-offset)return false;memcpy(out,mobile_host.config+offset,size);return true;}
static bool config_write(void *u,const void *in,uintptr_t offset,size_t size) {(void)u;if(offset>MOBILE_CONFIG_SIZE||size>MOBILE_CONFIG_SIZE-offset)return false;memcpy(mobile_host.config+offset,in,size);return true;}
static void time_latch(void *u,unsigned timer) {(void)u;if(timer<MOBILE_MAX_TIMERS)mobile_host.timer_us[timer]=mobile_host.elapsed_us;}
static bool time_check(void *u,unsigned timer,unsigned ms) {(void)u;return timer<MOBILE_MAX_TIMERS&&mobile_host.elapsed_us-mobile_host.timer_us[timer]>=(uint64_t)ms*1000;}
static bool sock_open(void *u,unsigned c,enum mobile_socktype t,enum mobile_addrtype a,unsigned p) {(void)u;return integral_gb_runtime_mobile_route_sock_open(mobile_host.routes,c,t,a,p);}
static void sock_close(void *u,unsigned c) {(void)u;integral_gb_runtime_mobile_route_sock_close(mobile_host.routes,c);}
static int sock_connect(void *u,unsigned c,const struct mobile_addr *a) {(void)u;return integral_gb_runtime_mobile_route_sock_connect(mobile_host.routes,c,a);}
static bool sock_false(void *u,unsigned c) {(void)u;(void)c;return false;}
static int sock_send(void *u,unsigned c,const void *d,unsigned n,const struct mobile_addr *a) {(void)u;return integral_gb_runtime_mobile_route_sock_send(mobile_host.routes,c,d,n,a);}
static int sock_recv(void *u,unsigned c,void *d,unsigned n,struct mobile_addr *a) {(void)u;return integral_gb_runtime_mobile_route_sock_recv(mobile_host.routes,c,d,n,a);}

void integral_mobile_close(void)
{
    if(mobile_host.bridge.connected)integral_gb_runtime_mobile_adapter_bridge_disconnect(&mobile_host.bridge);
    if(mobile_host.adapter){mobile_stop(mobile_host.adapter);free(mobile_host.adapter);}
    integral_gb_runtime_mobile_route_engine_free(mobile_host.routes);
    memset(&mobile_host,0,sizeof(mobile_host));integral_close();
}
const char *integral_mobile_error(void) {return mobile_error;}
unsigned integral_mobile_errors(void)
{
    return mobile_host.bridge.callback_errors+integral_gb_runtime_mobile_route_error_count(mobile_host.routes)+(mobile_error[0]?1:0);
}
int integral_mobile_configure(const char *path)
{
    if(!slots[0].game||mobile_host.adapter)return -1;
    mobile_error[0]=0;
    IntegralGBRuntimeMobileSessionManifest manifest;
    if(integral_gb_runtime_mobile_session_manifest_load(path,&manifest,mobile_error,sizeof(mobile_error)))return -1;
    const IntegralGBRuntimeMobileManifestArtifact *eeprom=NULL;
    for(size_t i=0;i<manifest.artifact_count;i++)if(!strcmp(manifest.artifacts[i].role,"adapter_eeprom"))eeprom=&manifest.artifacts[i];
    if(!eeprom||eeprom->size!=MOBILE_CONFIG_SIZE){snprintf(mobile_error,sizeof(mobile_error),"Invalid Mobile EEPROM size");return -1;}
    FILE *file=fopen(eeprom->path,"rb");if(!file)return -1;
    size_t count=fread(mobile_host.config,1,MOBILE_CONFIG_SIZE,file);fclose(file);if(count!=MOBILE_CONFIG_SIZE)return -1;
    mobile_host.routes=integral_gb_runtime_mobile_route_engine_new(&manifest,mobile_error,sizeof(mobile_error));if(!mobile_host.routes)return -1;
    struct mobile_adapter *a=mobile_host.adapter=mobile_new(&mobile_host);if(!a)return -1;
    mobile_def_debug_log(a,host_log);mobile_def_serial_disable(a,serial_disable);mobile_def_serial_enable(a,serial_enable);
    mobile_def_config_read(a,config_read);mobile_def_config_write(a,config_write);mobile_def_time_latch(a,time_latch);mobile_def_time_check_ms(a,time_check);
    mobile_def_sock_open(a,sock_open);mobile_def_sock_close(a,sock_close);mobile_def_sock_connect(a,sock_connect);mobile_def_sock_listen(a,sock_false);mobile_def_sock_accept(a,sock_false);mobile_def_sock_send(a,sock_send);mobile_def_sock_recv(a,sock_recv);
    mobile_config_load(a);mobile_config_set_device(a,MOBILE_ADAPTER_BLUE,true);
    struct mobile_addr4 dns={.type=MOBILE_ADDRTYPE_IPV4,.port=MOBILE_DNS_PORT,.host={127,0,0,1}};
    mobile_config_set_dns(a,(struct mobile_addr *)&dns,MOBILE_DNS1);mobile_config_set_dns(a,(struct mobile_addr *)&dns,MOBILE_DNS2);mobile_config_save(a);mobile_start(a);
    integral_gb_runtime_serial_peripheral_router_init(&mobile_host.router,slots[0].game);
    return integral_gb_runtime_mobile_adapter_bridge_connect(&mobile_host.bridge,slots[0].game,&mobile_host.router,a,NULL);
}
double integral_mobile_frame(unsigned keys)
{
    if(!mobile_host.adapter)return 0;
    double ms=integral_frame(keys);mobile_host.elapsed_us+=(uint64_t)(ms*1000.0);
    integral_gb_runtime_mobile_adapter_bridge_pump(&mobile_host.bridge);return ms;
}
int integral_mobile_reset(void)
{
    if(!mobile_host.adapter)return -1;
    mobile_stop(mobile_host.adapter);int result=integral_reset();
    integral_gb_runtime_mobile_adapter_bridge_reset_pipeline(&mobile_host.bridge);mobile_start(mobile_host.adapter);return result;
}
const char *integral_mobile_stats(void)
{
    IntegralGBRuntimeMobileRouteStats s;integral_gb_runtime_mobile_route_stats(mobile_host.routes,&s);
    snprintf(mobile_report,sizeof(mobile_report),"{\"serialBytes\":%u,\"errors\":%u,\"dnsRequests\":%u,\"httpRequests\":%u,\"matchedResponses\":%u,\"unauthorizedResponses\":%u,\"bodyRequests\":%u,\"bodyBytes\":%llu,\"replayResponses\":%u}",mobile_host.bridge.byte_transfers,integral_mobile_errors(),s.dns_requests,s.http_requests,s.matched_responses,s.unauthorized_responses,s.body_requests,(unsigned long long)s.body_bytes,s.replay_responses);
    return mobile_report;
}
