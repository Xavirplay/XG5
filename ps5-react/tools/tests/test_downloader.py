# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""The background downloader payload, end to end on this machine: a queue file starts a job, the
status file follows it, a pause holds it, a resume finishes it, and the file lands byte-identical."""
import hashlib
import http.server
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import test_network as fixture  # the server, the DATA and the compile flags come from there


def compile_daemon(directory):
    binary = directory / "downloader"
    subprocess.run(["clang++", "-std=gnu++20", "-O2", "-Wall", "-Wextra", "-Werror", "-pthread",
                    "-I", str(fixture.ROOT / "native/shared"),
                    str(fixture.ROOT / "native/ps5/payloads/downloader.cpp"),
                    str(fixture.ROOT / "native/shared/network.cpp"),
                    str(fixture.ROOT / "tools/tests/network_test_platform.cpp"),
                    "-lcurl", "-lcrypto", "-o", str(binary)], check=True)
    return binary


def wait_for_status(path, job_id, wanted, timeout=60):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            status = json.loads(Path(path).read_text())
            job = status["jobs"].get(job_id, {})
            if job.get("state") in wanted:
                return status
        except (OSError, ValueError, KeyError):
            pass
        time.sleep(0.1)
    raise AssertionError(f"{job_id} never reached {wanted}: {Path(path).read_text() if Path(path).exists() else 'missing'}")


def main():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), fixture.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    digest = hashlib.sha256(fixture.DATA).hexdigest()
    large_digest = hashlib.sha256(fixture.LARGE).hexdigest()

    directory = Path("/tmp/xg5-downloader-dbg")
    import shutil
    shutil.rmtree(directory, ignore_errors=True)
    directory.mkdir(parents=True)
    if True:
        daemon = compile_daemon(directory)

        queue, status = str(directory / "queue.txt"), str(directory / "status.json")
        command_folder = directory / "commands"
        command_folder.mkdir()
        commands = str(command_folder)
        destination = str(directory / "out.bin")

        # The request line goes over stdin, then the daemon never reads it again: closing the
        # launcher's end must not stop it — that is the whole point of the payload.
        process = subprocess.Popen([str(daemon)], stdin=subprocess.PIPE, text=True,
                                   stderr=open(directory / "daemon.err", "w"))
        Path(queue).write_text(f"job1\t{origin}/file\t{destination}\t\t{digest}\t{4*1024*1024}\t2\n")
        process.stdin.write(f"queue={queue} status={status} commands={commands}\n")
        process.stdin.flush()
        process.stdin.close()

        wait_for_status(status, "job1", ["completed"])
        assert Path(destination).read_bytes() == fixture.DATA
        assert process.poll() is None, "the daemon must not exit while the app is gone"

        # A pause holds the job; the app going away in between changes nothing; a resume finishes it.
        destination = str(directory / "paced.bin")
        Path(queue).write_text(f"job2\t{origin}/paced\t{destination}\t\t{large_digest}\t{4*1024*1024}\t2\n")
        Path(status).unlink(missing_ok=True)
        wait_for_status(status, "job2", ["downloading"])
        (command_folder / "1.cmd").write_text("pause job2\n")
        wait_for_status(status, "job2", ["paused"])
        time.sleep(1)  # as long as a game launch or a close would take
        (command_folder / "2.cmd").write_text("resume job2\n")
        try:
            wait_for_status(status, "job2", ["completed"], timeout=240)
        except AssertionError:
            ranges = [r[1] for r in fixture.Handler.requests if r[1].startswith("bytes=")]
            asked = sum(int(r.split("-", 1)[1].split("/")[0]) - int(r.split("=", 1)[1].split("-")[0]) + 1
                        for r in ranges if r != "bytes=0-0")
            raise AssertionError(f"ranges asked: {len(ranges)} requests, {asked:,} bytes; "
                                 f"last 10: {ranges[-10:]}") from None
        assert Path(destination).read_bytes() == fixture.LARGE
        assert process.poll() is None

        (command_folder / "3.cmd").write_text("shutdown\n")
        process.wait(timeout=10)
        print("downloader: queue, status, pause, resume, shutdown all verified")


if __name__ == "__main__":
    main()
