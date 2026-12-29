#!/usr/bin/env node
// Entry point: starts the adapter server (API façade + PWA shell + push scheduler).
//   node server.mjs            -> http://localhost:4173
//   PORT=8080 node server.mjs  -> custom port
// See adapter/server.mjs for environment variables.

import { startServer } from './adapter/server.mjs';

startServer();
