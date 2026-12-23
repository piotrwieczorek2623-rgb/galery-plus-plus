'use strict';
// Dołączony ffmpeg jest statyczny i wywraca się na plikach TS/MTS, gdy sięga po systemowe tablice znaków.
// Wskazanie pustego katalogu wyłącza to sięganie; obraz i dźwięk na tym nie tracą.
const child = require('child_process');
const env = { ...process.env, GCONV_PATH: '/nonexistent' };
module.exports = { spawn: (bin, args, opts) => child.spawn(bin, args, { ...opts, env }) };
