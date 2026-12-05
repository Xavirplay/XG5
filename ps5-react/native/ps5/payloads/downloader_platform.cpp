// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
// The downloader payload's network platform: the same libSceNet bring-up the app's
// network_platform.cpp does, minus the app-only pieces. A loader payload already runs
// with the jailbreak's filesystem elevation, so only the certificate store is checked.
#include "network.hpp"
#include <unistd.h>

extern "C" {
int sceNetInit(void);
int sceNetTerm(void);
int sceNetPoolCreate(const char*, int, int);
int sceNetPoolDestroy(int);
}

namespace network {
namespace { int pool = -1; }

bool platform_start(std::string& error) {
  if (access("/system/common/cert/CA_LIST.cer", R_OK) != 0) {
    error = "background networking cannot read the system certificate store"; return false;
  }
  pool = sceNetPoolCreate("xg5-downloader", 1024*1024, 0);
  if (pool < 0) {
    error = "background networking could not create its libSceNet pool"; return false;
  }
  return true;
}

void platform_stop() {
  if (pool >= 0) sceNetPoolDestroy(pool);
  pool = -1;
  sceNetTerm();
}

const char* ca_path() { return "/system/common/cert/CA_LIST.cer"; }

void platform_log(const char* line) { std::fputs(line, stderr); std::fputc('\n', stderr); }
}
