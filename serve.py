#!/usr/bin/env python3
"""
Offer 对比看板 · 本地服务

两个职责：
1. 提供静态文件服务，并禁用缓存 —— 改完文件刷新就能看到最新版
2. 提供 /api/state 读写接口，把数据落到本地的 data/state.json

用法：
    python3 serve.py                # 默认只监听本机 127.0.0.1:8000
    python3 serve.py --port 8080
    python3 serve.py --lan          # 显式开启局域网访问（监听 0.0.0.0，手机同一 Wi-Fi 可访问）
    python3 serve.py --host 192.168.1.20   # 只监听某一块网卡

数据文件：
    data/state.json        当前数据（原子写入）
    data/state.bak.json    上一次保存的版本（可用于回滚）
    data/history/*.json    最近 N 次保存的快照（默认保留 20 份）

写接口的保护：Content-Type 必须是 application/json，且带 Origin 头时必须与 Host 同源
（挡住浏览器里的跨站写入）。但没有鉴权 —— 默认只监听本机；用 --lan 暴露到局域网后，
同网段任何人都能读写你的薪资数据，请只在可信网络使用，不要把端口暴露到公网。
"""

import argparse
import json
import os
import shutil
import socket
import sys
import tempfile
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(HERE, "data")
STATE_PATH = os.path.join(DATA_DIR, "state.json")
BACKUP_PATH = os.path.join(DATA_DIR, "state.bak.json")
HISTORY_DIR = os.path.join(DATA_DIR, "history")
MAX_HISTORY = 20
MAX_BODY = 8 * 1024 * 1024  # 8 MB，够存几百份 offer


def ensure_dirs():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(HISTORY_DIR, exist_ok=True)


def atomic_write(path, text):
    """先写临时文件再替换，避免写到一半断电导致 JSON 损坏"""
    directory = os.path.dirname(path)
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".tmp-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def rotate_history(text):
    stamp = time.strftime("%Y%m%d-%H%M%S")
    target = os.path.join(HISTORY_DIR, stamp + ".json")
    try:
        with open(target, "w", encoding="utf-8") as handle:
            handle.write(text)
    except OSError:
        return
    # 只保留最近 MAX_HISTORY 份
    files = sorted(
        (os.path.join(HISTORY_DIR, name) for name in os.listdir(HISTORY_DIR) if name.endswith(".json")),
        key=os.path.getmtime,
    )
    for old in files[:-MAX_HISTORY]:
        try:
            os.unlink(old)
        except OSError:
            pass


def read_state():
    for path in (STATE_PATH, BACKUP_PATH):
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as handle:
                    return json.load(handle)
            except (OSError, json.JSONDecodeError):
                continue
    return None


def write_state(payload):
    ensure_dirs()
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    if os.path.exists(STATE_PATH):
        try:
            shutil.copyfile(STATE_PATH, BACKUP_PATH)
        except OSError:
            pass
    atomic_write(STATE_PATH, text)
    rotate_history(text)
    return len(text)


class Handler(SimpleHTTPRequestHandler):
    server_version = "OfferDashboard/2.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=HERE, **kwargs)

    # ---------------------------- 响应头 ----------------------------

    def end_headers(self):
        # 关键：禁用缓存，避免改了文件浏览器还在用旧的 CSS / JS
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, fmt, *args):
        # 只打印 API 调用和错误，静态资源刷屏没意义
        line = fmt % args
        if "/api/" in line or " 4" in line or " 5" in line:
            sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), line))

    # ---------------------------- API ----------------------------

    def _send_json(self, payload, status=HTTPStatus.OK):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] == "/api/state":
            state = read_state()
            if state is None:
                self._send_json({"ok": True, "data": None, "path": STATE_PATH}, HTTPStatus.OK)
            else:
                self._send_json({
                    "ok": True,
                    "data": state,
                    "path": STATE_PATH,
                    "savedAt": state.get("savedAt"),
                })
            return
        if self.path.split("?")[0] == "/api/health":
            self._send_json({"ok": True, "dataDir": DATA_DIR})
            return
        super().do_GET()

    def do_HEAD(self):
        if self.path.split("?")[0].startswith("/api/"):
            self._send_json({"ok": True})
            return
        super().do_HEAD()

    def _origin_ok(self):
        """带 Origin 的请求必须与 Host 同源；没有 Origin（curl / 同源 fetch）放行。"""
        origin = self.headers.get("Origin")
        if not origin:
            return True
        host = (self.headers.get("Host") or "").strip().lower()
        return urlparse(origin).netloc.lower() == host

    def do_PUT(self):
        if self.path.split("?")[0] != "/api/state":
            self._send_json({"ok": False, "error": "not found"}, HTTPStatus.NOT_FOUND)
            return

        if not self._origin_ok():
            self._send_json({"ok": False, "error": "cross-origin write refused"}, HTTPStatus.FORBIDDEN)
            return

        content_type = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if content_type != "application/json":
            self._send_json({"ok": False, "error": "Content-Type must be application/json"},
                            HTTPStatus.UNSUPPORTED_MEDIA_TYPE)
            return

        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            self._send_json({"ok": False, "error": "invalid body size"}, HTTPStatus.BAD_REQUEST)
            return

        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            self._send_json({"ok": False, "error": "invalid json: %s" % error}, HTTPStatus.BAD_REQUEST)
            return

        if not isinstance(payload, dict) or not isinstance(payload.get("offers"), list):
            self._send_json({"ok": False, "error": "payload must contain offers[]"}, HTTPStatus.BAD_REQUEST)
            return

        payload.setdefault("app", "offer-dashboard")
        payload["savedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S")

        try:
            size = write_state(payload)
        except OSError as error:
            self._send_json({"ok": False, "error": str(error)}, HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        self._send_json({
            "ok": True,
            "path": STATE_PATH,
            "savedAt": payload["savedAt"],
            "bytes": size,
            "offers": len(payload["offers"]),
        })

    def do_POST(self):
        self._send_json({"ok": False, "error": "use PUT /api/state"}, HTTPStatus.METHOD_NOT_ALLOWED)


def local_ips():
    ips = []
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        ips.append(sock.getsockname()[0])
        sock.close()
    except OSError:
        pass
    return ips


def main():
    parser = argparse.ArgumentParser(description="Offer 对比看板本地服务")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址（默认仅本机 127.0.0.1）")
    parser.add_argument("--lan", action="store_true", help="监听 0.0.0.0，允许局域网设备访问（无鉴权！）")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if args.lan:
        args.host = "0.0.0.0"
    exposed = args.host not in ("127.0.0.1", "localhost", "::1")

    ensure_dirs()
    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    httpd.daemon_threads = True

    print("Offer 对比看板已启动")
    print("  本机：   http://localhost:%d" % args.port)
    if exposed:
        for ip in local_ips():
            print("  局域网： http://%s:%d" % (ip, args.port))
        print("  ⚠ 已向局域网开放且无鉴权：同网段任何人都能读写你的薪资数据，请只在可信网络使用")
    print("  数据文件：%s" % STATE_PATH)
    print("  停止服务：Ctrl+C\n")

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
