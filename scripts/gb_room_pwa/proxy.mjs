// SPDX-License-Identifier: GPL-3.0-or-later
// Test-only path alias; static files are served by the PWA-owned dev server.
import {serveDev} from '../../PWAClient/tools/dev_server.mjs';
const [front,api,gateway]=process.argv.slice(2).map(Number);
serveDev({port:front,apiOrigin:`http://127.0.0.1:${api}`,gatewayOrigin:`http://127.0.0.1:${gateway}`,publicPath:'/pwa/',apiBase:'/',gatewayPath:'/gb-room-relay'});
