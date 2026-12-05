// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
// One bridge to the jailbreak's payload loader: send an ELF from the app folder with its request
// line. Unlike the capture and installer spawns, the caller closes the socket at once — the
// background downloader reads its single request and then detaches from this app's lifetime.
#include "host_api.hpp"
#include "../ps5/payload_loader.hpp"
#include <cstring>

namespace {
bool clean(JSContext* ctx, JSValueConst value, std::string& out, unsigned cap, const char* what) {
  if (!JS_IsString(value)) return false;
  size_t length = 0;
  const char* input = JS_ToCStringLen(ctx, &length, value);
  if (!input) return false;
  const bool valid = length && length <= cap && !std::memchr(input, 0, length) &&
    !std::memchr(input, '\n', length);
  if (valid) out.assign(input, length);
  JS_FreeCString(ctx, input);
  if (!valid) JS_ThrowTypeError(ctx, "Payloads.run: %s must be 1..%u bytes without NUL or newline", what, cap);
  return valid;
}

JSValue run(JSContext* ctx, JSValueConst, int argc, JSValueConst* argv) {
  std::string program, request;
  if (argc < 2 || !clean(ctx, argv[0], program, 64, "program") ||
      !clean(ctx, argv[1], request, 4096, "request"))
    return JS_ThrowTypeError(ctx, "Payloads.run: expected the payload file name and its request line");
  std::string error;
  const int socket = payload_loader::send(program.c_str(), request, 5'000'000, "Payloads.run", error);
  if (socket < 0) return JS_ThrowPlainError(ctx, "Payloads.run: %s", error.c_str());
  payload_loader::close(socket);
  return JS_TRUE;
}
}

JSValue ps5_react_payload_api(JSContext* ctx) {
  JSValue api = JS_NewObject(ctx);
  JS_SetPropertyStr(ctx, api, "run", JS_NewCFunction(ctx, run, "run", 2));
  return api;
}
