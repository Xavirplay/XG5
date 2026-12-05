// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
// The background downloader: a loader payload that outlives the app. The app hands three file
// paths over stdin — a queue to download, a status file to rewrite, a commands file to obey —
// and this program then stops reading stdin: closing the app must not stop it, and neither may
// a game. The engine inside is the app's own downloader, so the .part/.resume checkpoints it
// writes are exactly the ones the app resumes; the queue, status and command files are plain
// text the app writes and reads, and the daemon stays the muscle only.
//
//   queue line:    <id>\t<url>\t<destination>\t<expectedBytes>\t<sha256>\t<rangeBytes>[\t<connections>]
//   command file:  any name inside the commands folder; its lines are the verbs below. The daemon
//                  unlinks each file it processed, so app and daemon never rewrite the same file.
//   status file:   {"jobs":{"<id>":{"state":"downloading","written":N,"total":N,"error":""}}}
//
// A queue line is ingested once, whatever happens after: pause and resume act on the held job,
// and the app removes a job's line from the queue file when it deletes the download.
#include "network.hpp"
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <map>
#include <sstream>
#include <string>
#include <thread>
#include <unistd.h>
#include <vector>
#include <fcntl.h>
#include <sys/file.h>
#include <dirent.h>

namespace {

struct Job {
  std::string id, url, destination, sha256;
  std::uint64_t expected = 0, range_bytes = 0;
  network::Request request;  // built once from the queue line, reused by every resume
};

bool read_line(std::string& line) {  // one line from stdin, the loader's socket
  line.clear();
  for (char c; ::read(0, &c, 1) == 1;) {
    if (c == '\n') return !line.empty();
    if ((unsigned char)c < 32) return false;
    line += c;
  }
  return false;
}

std::map<std::string, std::string> parse_request(const std::string& line) {
  std::map<std::string, std::string> out;
  std::string item;
  for (std::istringstream input(line); input >> item;) {
    const auto equals = item.find('=');
    if (equals != std::string::npos) out[item.substr(0, equals)] = item.substr(equals + 1);
  }
  return out;
}

// New queue lines become jobs; lines whose id this run ever saw are skipped, so the app may
// rewrite the file freely — a paused or deleted job never restarts from its old line.
std::vector<Job> read_queue(const std::string& path, const std::map<std::string, char>& seen) {
  std::vector<Job> out;
  std::ifstream file(path);
  for (std::string line; std::getline(file, line);) {
    if (line.empty()) continue;
    std::istringstream input(line);
    Job job;
    std::string expected, range, connections;
    if (!std::getline(input, job.id, '\t') || !std::getline(input, job.url, '\t') ||
        !std::getline(input, job.destination, '\t') || !std::getline(input, expected, '\t') ||
        !std::getline(input, job.sha256, '\t') || !std::getline(input, range, '\t') ||
        !std::getline(input, connections)) continue;
    if (job.url.empty() || job.destination.empty() || seen.count(job.id)) continue;
    job.expected = std::strtoull(expected.c_str(), nullptr, 10);
    job.range_bytes = std::strtoull(range.c_str(), nullptr, 10);
    job.request.url = job.url;
    job.request.destination = job.destination;
    job.request.connections = 64;
    job.request.adaptive = true;
    job.request.recover_completed = true;
    job.request.reject_html = true;
    if (job.expected) job.request.expected_bytes = job.expected;
    if (job.sha256.size() == 64) job.request.sha256 = job.sha256;
    if (job.range_bytes) job.request.range_bytes = job.range_bytes;
    if (const auto count = std::strtoul(connections.c_str(), nullptr, 10)) job.request.connections = count;
    out.push_back(std::move(job));
  }
  return out;
}

std::string escaped(const std::string& value) {
  std::string out = "\"";
  for (unsigned char c : value) {
    if (c == '"' || c == '\\') { out += '\\'; out += static_cast<char>(c); }
    else if (c < 32) { char text[7]; std::snprintf(text, sizeof text, "\\u%04x", c); out += text; }
    else out += static_cast<char>(c);
  }
  return out + '"';
}

void write_status(const std::string& path, const std::map<std::string, std::string>& states,
                  const std::map<std::string, std::uint64_t>& written,
                  const std::map<std::string, std::uint64_t>& totals,
                  const std::map<std::string, std::string>& errors) {
  std::ostringstream out;
  out << "{\"jobs\":{";
  bool first = true;
  for (const auto& [id, state] : states) {
    if (!first) out << ',';
    first = false;
    out << escaped(id) << ":{\"state\":" << escaped(state)
        << ",\"written\":" << (written.count(id) ? written.at(id) : 0)
        << ",\"total\":" << (totals.count(id) ? totals.at(id) : 0)
        << ",\"error\":" << escaped(errors.count(id) ? errors.at(id) : "") << '}';
  }
  out << "}}";
  const std::string temporary = path + ".tmp";
  if (std::ofstream file(temporary); file) file << out.str();
  std::rename(temporary.c_str(), path.c_str());
}

}  // namespace

int main() {
  std::string request;
  if (!read_line(request)) return 1;
  const auto args = parse_request(request);
  const auto queue = args.find("queue"), status = args.find("status"), commands = args.find("commands");
  if (queue == args.end() || status == args.end() || commands == args.end()) return 1;
  // One downloader at a time: a second app launch spawns a second payload, and this lock makes it
  // exit at once — the running one keeps serving the same files the new app writes.
  const std::string lock_path = status->second + ".lock";
  const int lock_file = ::open(lock_path.c_str(), O_CREAT | O_RDONLY, 0600);
  if (lock_file < 0 || flock(lock_file, LOCK_EX | LOCK_NB) != 0) {
    if (lock_file >= 0) ::close(lock_file);
    return 3;  // already running: the app's files reach the running daemon
  }
  if (!network::start()) return 2;

  std::map<std::string, char> seen;           // every queue id ever ingested this run
  std::map<std::string, Job> jobs;            // kept for pause, resume and status
  std::map<std::string, std::uint32_t> ids;   // job id → engine id while in play
  std::map<std::string, char> held;           // paused jobs
  std::map<std::string, char> resuming;       // jobs whose resume waits for the cancel to drain
  std::map<std::string, std::string> states, errors;
  std::map<std::string, std::uint64_t> written, totals;
  bool shutdown = false;

  // A job starts here and again on every resume: the engine's own checkpoint brings it back to
  // the bytes on disk, so a re-enqueue after pause costs only what was in flight.
  const auto play = [&](const std::string& id) {
    std::string error;
    if (const auto engine_id = network::enqueue(jobs.at(id).request, error)) {
      ids[id] = engine_id; states[id] = "downloading"; errors.erase(id);
    } else {
      states[id] = "failed"; errors[id] = error;
    }
  };

  for (;;) {
    for (Job& job : read_queue(queue->second, seen)) {
      const auto id = job.id;
      seen[id] = 1;
      written[id] = 0; totals[id] = 0;
      jobs[id] = std::move(job);
      play(id);
    }

    // Every command file is unlinked once read: each verb acts here or is a no-op, and the app can
    // re-issue a command it cares about until the status file shows it. A resume that arrives while
    // the engine is still draining its cancel waits in `resuming` and re-enqueues right after.
    if (DIR* folder = opendir(commands->second.c_str())) {
      while (const dirent* entry = readdir(folder)) {
        const std::string name = entry->d_name;
        if (name.size() < 5 || name.substr(name.size() - 4) != ".cmd") continue;
        std::ifstream command_file(commands->second + "/" + name);
        for (std::string line; std::getline(command_file, line);) {
          std::istringstream input(line);
          std::string verb, id;
          input >> std::ws >> verb;
          if (verb.empty()) continue;
          input >> std::ws >> id;
          const auto job = jobs.find(id);
          if (verb == "shutdown") shutdown = true;
          else if (verb == "pause" && ids.count(id)) {
            resuming.erase(id); held[id] = 1;
            network::cancel(ids.at(id));
            states[id] = "pausing";
          } else if (verb == "resume" && job != jobs.end()) {
            held.erase(id);
            if (ids.count(id)) { resuming[id] = 1; states[id] = "pausing"; }  // the cancel must drain first
            else play(id);  // the engine's own checkpoint resumes from the bytes on disk
          } else if (verb == "cancel" && job != jobs.end()) {
            held.erase(id); resuming.erase(id);
            if (const auto engine_id = ids.find(id); engine_id != ids.end()) network::cancel(engine_id->second);
            states[id] = "cancelling";
          }
        }
        ::unlink((commands->second + "/" + name).c_str());
      }
      closedir(folder);
    }
    if (shutdown) break;

    // The engine's finished jobs come back through poll. Registrations of jobs that ended are
    // collected and dropped after the pass — a resume that re-enqueues inside the pass overwrites
    // the job's registration with the new engine id, and the old one is what must be dropped.
    std::vector<std::uint32_t> ended;
    for (const auto& snapshot : network::poll()) {
      for (const auto& [id, engine_id] : ids) {
        if (engine_id != snapshot.id) continue;
        states[id] = snapshot.state;
        written[id] = snapshot.written;
        if (snapshot.total_known) totals[id] = snapshot.total;
        if (snapshot.state == "failed") errors[id] = snapshot.error;
        if (snapshot.state == "completed" || snapshot.state == "failed" || snapshot.state == "cancelled") {
          ended.push_back(engine_id);
          if (snapshot.state == "cancelled") {
            if (resuming.count(id)) { resuming.erase(id); play(id); }  // the drain ended: back in
            else if (held.count(id)) states[id] = "paused";            // the pause holds
            else jobs.erase(id);                                       // a plain cancel deletes
          } else {
            held.erase(id); resuming.erase(id);
          }
        }
        break;
      }
    }
    for (const std::uint32_t engine_id : ended)
      for (auto it = ids.begin(); it != ids.end();)
        it->second == engine_id ? it = ids.erase(it) : ++it;

    write_status(status->second, states, written, totals, errors);
    std::this_thread::sleep_for(std::chrono::milliseconds(250));
  }

  for (const auto& [id, engine_id] : ids) network::cancel(engine_id);
  network::stop();
  return 0;
}
