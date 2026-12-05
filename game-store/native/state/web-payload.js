// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {Http, Payloads} from '@ps5-react/core';

// The web payload is its own process: the app sends xg5_web.elf to the console's ELF loader, and
// the server keeps running after the app closes (it ends on a console restart unless a payload
// manager starts it at boot). A refused connection costs the engine eight retries, so the probe is
// raced against a short timer: the address appears as soon as the payload answers, never later.
const HEALTH = 'http://127.0.0.1:8090/api/health';
let address = '';
let attempting = false;

/** `192.168.1.50:8090`, from the payload's own view of its LAN address; '' until it answers. */
export const webAddress = () => address;

function probe() {
  const request = Http.request(HEALTH, {maxBytes: 256}).then(async response => {
    if (!response.ok) return false;
    const data = await response.json();
    address = data && data.ip && data.ip !== '0.0.0.0' ? `${data.ip}:${data.port}` : '';
    return true;
  }).catch(() => false);
  return Promise.race([request, new Promise(resolve => setTimeout(() => resolve(false), 1500))]);
}

export async function startWebPayload() {
  if (attempting) return false;
  attempting = true;
  // Start it first: a payload already bound makes the new process exit, which is harmless, while
  // probing an absent server first holds the screen's requests for a minute.
  try { Payloads.run('xg5_web.elf', 'start'); } catch (error) {
    console.log(`[web] payload not started: ${error.message}`);
    return false;
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (await probe()) return true;
  }
  return false;
}
